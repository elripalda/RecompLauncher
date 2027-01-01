//! Launcher profiles: what RecompLauncher needs to know to set a recomp up and change its settings
//! without the recomp's own launcher. Where the player's copy of the game goes, which program to
//! start and how, where its settings file is, and which settings to offer.
//!
//! A developer ships one as `recomplauncher.json` in their release (it lands in the game's folder),
//! or the catalog carries it (`"launcher": {...}`, or `"launcher_for"` by system), or one is built in here (none right now; docs/examples has two).
//! docs/DEVELOPERS.md describes the format.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use crate::nup;

#[path = "profile_changes.rs"]
mod changes;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Profile {
    /// Named disc/DLC inputs and explicit key dependencies. See docs/SETUP-INPUTS.md.
    #[serde(default, deserialize_with = "crate::inputs::read")]
    pub inputs: Vec<crate::inputs::Input>,
    #[serde(skip)]
    pub input_paths: BTreeMap<String, PathBuf>,
    /// The paths the launcher last wrote into the settings files, by input, supplied by the
    /// launcher: once a file isn't picked, only that value goes, never one the player chose in the
    /// game itself.
    #[serde(skip)]
    pub input_written: BTreeMap<String, PathBuf>,
    /// Optional inputs this launcher skipped (a shared type or role it doesn't know, or DLSS on a PC
    /// it doesn't apply to), and the other games' inputs when one game of several is played: their
    /// {input:...} arguments are left out instead of failing.
    #[serde(skip)]
    pub skipped_inputs: Vec<String>,
    /// The installed build's platform preference, supplied by the launcher, never a manifest.
    #[serde(skip)]
    pub windows_build: Option<bool>,
    /// The Windows user folder in the Proton or Wine prefix that the installed game keeps its files
    /// in (saves::prefix_user), supplied by the launcher, never a manifest.
    #[serde(skip)]
    pub prefix_user: Option<PathBuf>,
    #[serde(default)]
    pub format: u32,
    /// GitHub repo this built-in profile is for.
    #[serde(default)]
    pub repo: String,
    #[serde(default)]
    pub game: Option<GameCopy>,
    #[serde(default)]
    pub start: Option<Start>,
    #[serde(default)]
    pub config: Vec<Config>,
    #[serde(default)]
    pub folders: BTreeMap<String, Vec<Place>>,
    /// Exit codes and what they mean, said to the player.
    #[serde(default)]
    pub exit_codes: BTreeMap<String, String>,
    /// The game shows its own Discord status, so the launcher shows none while it runs. Left out of
    /// the profile when it isn't given, so setups fingerprinted before it existed stay as they were.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub handles_discord_presence: bool,
    #[serde(default)]
    pub settings: Vec<Setting>,
    /// Groups of settings, next to "settings": a whole group can be advanced (hidden until the
    /// player shows advanced options).
    #[serde(default)]
    pub groups: Vec<Group>,
    #[serde(default)]
    pub actions: Vec<Action>,
    /// The recomp's own setup step, run once after the player's copy is picked (and again when
    /// it changes): pulls what the game needs from the disc, builds caches.
    #[serde(default)]
    pub prepare: Option<Prepare>,
    /// Whether looks (ReShade filters) can be used with it, and how.
    #[serde(default)]
    pub looks: Option<crate::looks::ProfileLooks>,
    /// Where its mods come from and how it reads them, as written: read with mods::source, so a
    /// mistake in it costs only the Mods tab, never the whole file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mods: Option<Value>,
    /// What it needs from the PC, by system (sysneeds.rs). Left out of the profile when it isn't
    /// given, so setups fingerprinted before it existed stay as they were.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<crate::sysneeds::SystemNeeds>,
    /// Where the game keeps its saves: folders, files, or `*` patterns, with the same {local},
    /// {documents}, {install}... as everywhere else. Backups and cloud saves copy these.
    #[serde(default)]
    pub saves: Vec<String>,
    /// The games a recomp that carries several lists (see games.rs), as written: read with
    /// games::of, which leaves out what doesn't fit instead of failing the whole file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub games: Option<Value>,
    /// What a plugin's program takes of the player's own files (plugin_setup.rs), never read from a
    /// recomp's file.
    #[serde(skip)]
    pub player_games: Option<crate::player_games::Takes>,
    /// Whose this profile is (see Origin), worked out by `find`, never read from a file.
    #[serde(skip)]
    pub origin: Origin,
    /// The parts (top-level keys) our own profile filled in on top of the project's file: the
    /// project's file wins, ours only adds what it lacks entirely. Empty when there's no mix.
    #[serde(skip)]
    pub ours_parts: Vec<String>,
    /// The player's slider values for settings on the command line (setting id -> value), from
    /// the Library: filled in by the launcher, never read from the file.
    #[serde(skip)]
    pub slider_vals: BTreeMap<String, String>,
}

/// A program in the release that sets the game up without showing a window. It may print lines
/// like `progress 0.4 Unpacking menu art` while it works, and exits 0 when it's done.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Prepare {
    pub program: Vec<String>,
    #[serde(default)]
    pub args: Vec<String>,
    /// What the setup screen calls this step.
    #[serde(default)]
    pub label: String,
    /// Ticks on the setup screen before the step runs, each adding its arguments when it's on
    /// (a library the builder downloads under a company's license, say).
    #[serde(default, deserialize_with = "options_lenient", skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<PrepareOption>,
    /// Not part of the SDK anymore: every new release builds again by itself. Read only to tell,
    /// once, whether a setup from before format 3 was current (lib.rs, old_setup).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub version: String,
    /// Files the step leaves when it has finished, under {install} or {data}. All there: the
    /// game is set up, even when another launcher built it.
    #[serde(default, deserialize_with = "paths_lenient", skip_serializing_if = "Vec::is_empty")]
    pub done: Vec<String>,
    /// Environment variables for the step, as `start.env`. Left out of the profile when there are
    /// none, so setups fingerprinted before it existed stay as they were.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    /// The step keeps what it needs from the copy in the game's build folder (folders.game), and
    /// runs again from there without the copy: then the arguments with {game} are left out.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub keeps_copy: bool,
    /// The installed build is the Windows one, as the profile's own `windows_build`, so the step
    /// picks the same kind of program Play starts. Supplied by the launcher, never a manifest.
    #[serde(skip)]
    pub windows_build: Option<bool>,
    /// The profile's own `prefix_user`.
    #[serde(skip)]
    pub prefix_user: Option<PathBuf>,
    /// The link its AppImage is told as its folder, when it needs one (see appdir_link). Never in
    /// recomplauncher.json: the launcher fills it.
    #[serde(skip)]
    pub appdir: Option<PathBuf>,
}

/// A path or a list of them; anything else is nothing.
fn paths_lenient<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    let v = Value::deserialize(d)?;
    Ok(match v {
        Value::String(s) if !s.trim().is_empty() => vec![s],
        Value::Array(l) => l.into_iter().filter_map(|x| x.as_str().map(str::to_string)).filter(|x| !x.trim().is_empty()).collect(),
        _ => vec![],
    })
}

/// prepare.options as written, each one that can be read: one with a value of the wrong type is
/// left out (the developer check names it), never the whole file, so the game still sets up.
fn options_lenient<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<PrepareOption>, D::Error> {
    let v = Value::deserialize(d)?;
    Ok(v.as_array().map(|l| l.iter().filter_map(|o| serde_json::from_value::<PrepareOption>(o.clone()).ok()).collect()).unwrap_or_default())
}

/// One tick for the setup step.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PrepareOption {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub note: String,
    /// Added after the step's own arguments when the tick is on.
    #[serde(default)]
    pub args: Vec<String>,
    /// Shown only on these systems ("windows", "linux", "macos"); every one when empty.
    #[serde(default)]
    pub os: Vec<String>,
    /// Shown only with this brand of graphics card: "nvidia" (an RTX card, as DLSS needs) or "amd".
    #[serde(default)]
    pub gpu: String,
    /// What the player accepts by ticking it. With one, the tick starts off.
    #[serde(default)]
    pub license: Option<OptionLicense>,
    /// Whether it starts ticked (on when not given). Ignored with a license.
    #[serde(default, rename = "default")]
    pub start_on: Option<bool>,
    /// Setup can't run until it's ticked (a license the build can't do without). It still starts
    /// off with a license: only the player accepts one.
    #[serde(default)]
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct OptionLicense {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub url: String,
}

impl PrepareOption {
    /// Whether it's offered on this PC: its system, and its brand of graphics card.
    pub fn applies(&self, os: &str, nvidia_rtx: bool, amd: bool) -> bool {
        (self.os.is_empty() || self.os.iter().any(|o| o.eq_ignore_ascii_case(os)))
            && match self.gpu.to_ascii_lowercase().as_str() {
                "" => true,
                "nvidia" => nvidia_rtx,
                "amd" => amd,
                _ => false,
            }
    }
    /// As the player set it; else on (or as its "default" says), and off with a license.
    pub fn on(&self, picked: &BTreeMap<String, bool>) -> bool {
        picked.get(&self.id).copied().unwrap_or(self.license.is_none() && self.start_on.unwrap_or(true))
    }
}

impl Prepare {
    /// Its finished files (`done`): None when it lists none, else whether every one is there.
    pub fn done_in(&self, install: &Path) -> Option<bool> {
        if self.done.is_empty() {
            return None;
        }
        Some(self.done_paths(install).iter().all(|d| d.exists()))
    }

    /// Its finished files (`done`), filled in.
    pub fn done_paths(&self, install: &Path) -> Vec<PathBuf> {
        self.done.iter().map(|d| path_in(d, install, self.prefix_user.as_deref())).collect()
    }

    /// The options this PC is offered.
    pub fn options_here(&self, os: &str, nvidia_rtx: bool, amd: bool) -> Vec<&PrepareOption> {
        self.options.iter().filter(|o| !o.id.is_empty() && !o.label.is_empty() && o.applies(os, nvidia_rtx, amd)).collect()
    }
    /// The options this PC is offered that the player hasn't answered yet (none kept for them).
    pub fn unanswered(&self, os: &str, nvidia_rtx: bool, amd: bool, picked: &BTreeMap<String, bool>) -> Vec<&PrepareOption> {
        self.options_here(os, nvidia_rtx, amd).into_iter().filter(|o| !picked.contains_key(&o.id)).collect()
    }
    /// The arguments the ticked options add, in their order.
    pub fn option_args(&self, os: &str, nvidia_rtx: bool, amd: bool, picked: &BTreeMap<String, bool>) -> Vec<String> {
        self.options_here(os, nvidia_rtx, amd).into_iter().filter(|o| o.on(picked)).flat_map(|o| o.args.iter().cloned()).collect()
    }
    /// The required options this PC is offered that aren't ticked: setup waits for them.
    pub fn unticked_required(&self, os: &str, nvidia_rtx: bool, amd: bool, picked: &BTreeMap<String, bool>) -> Vec<&PrepareOption> {
        self.options_here(os, nvidia_rtx, amd).into_iter().filter(|o| o.required && !o.on(picked)).collect()
    }
}

impl Prepare {
    /// `prepare.env`, filled in; names that aren't allowed are left out, and so is a value with a
    /// named input still in it (`with_inputs` fills those in first: an optional DLC the player
    /// didn't give is left out, as in `prepare.args`).
    pub fn env_vars(&self, install: &Path, copy: Option<&Path>) -> Vec<(String, String)> {
        let mut out = vec![];
        for (k, v) in self.env.iter().filter(|(k, _)| env_name_ok(k)) {
            // Run again without the copy (keeps_copy): a value naming it is left out, as in args.
            if copy.is_none() && v.contains("{game}") {
                continue;
            }
            let value = fill(v, install, copy, self.prefix_user.as_deref());
            if value.contains("{input:") {
                continue;
            }
            out.push((k.clone(), value));
        }
        out
    }

    /// The step with the player's named inputs in its arguments and environment.
    /// `wine`: a Windows step run through Proton or Wine on Linux, given the paths as it reads them.
    pub fn with_inputs(&self, inputs: &BTreeMap<String, PathBuf>, wine: bool) -> Prepare {
        let mut pr = self.clone();
        // Omit an argument containing an absent optional/conditional token. Put flags in the same
        // argument (e.g. --dlc={input:dlc}) so a flag cannot steal the next value.
        pr.args = crate::inputs::arguments(&self.args, inputs, wine);
        pr.env = self.env.iter().map(|(k, v)| (k.clone(), crate::inputs::expand(v, inputs, wine))).collect();
        pr
    }

    /// Whether it's a Windows program that runs through Proton or Wine here (on Linux), as the
    /// game's own Windows build does.
    pub fn through_proton(&self, install: &Path) -> bool {
        !cfg!(windows) && self.program_in(install).is_some_and(|e| crate::proton::is_windows_program(&e))
    }

    /// Its program in the game's folder: a name it gives (one made for the installed build first,
    /// as Play picks), or on Linux and Mac the native build by the same name (a release's
    /// Game-nightly-4-x86_64.AppImage for "Game.AppImage"), as Play finds the game's own program.
    pub fn program_in(&self, install: &Path) -> Option<PathBuf> {
        let windows_build = self.windows_build.unwrap_or(cfg!(windows));
        let named = listed_program(install, &self.program, windows_build).map(|(_, p)| p);
        if named.is_some() || cfg!(windows) {
            return named;
        }
        self.program.iter().find_map(|p| twin_beside(install, p))
    }
}

/// A known good dump of the disc (from Redump), to check the player's copy against.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Dump {
    /// Said when it matches ("USA", "Europe").
    pub name: String,
    #[serde(default)]
    pub size: u64,
    /// CRC32 of the whole image, hex.
    pub crc32: String,
}

/// The player's own copy of the game.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GameCopy {
    /// "iso", "folder" or "iso_or_folder".
    #[serde(default = "iso")]
    pub kind: String,
    /// Said when asking for it ("your disc image (.iso) of ...").
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub check: Check,
    /// Known good dumps of the disc image.
    #[serde(default)]
    pub dumps: Vec<Dump>,
    /// A folder inside the game's folder the recomp reads the copy from (`assets`, `PSP_DATA`,
    /// `.` for the game's folder itself). The launcher puts the copy there before each start: a
    /// folder's contents as links, a disc image as a link (or a copy on another drive).
    #[serde(default)]
    pub into: String,
    /// The name a single-file copy (a ROM) must have there, e.g. `sote.us.v1.2.z64`.
    #[serde(default)]
    pub name: String,
    /// A disc image the launcher unpacks for a recomp that reads extracted files: "xdvdfs" (Xbox,
    /// Xbox 360) or "iso9660" (PlayStation 2, PSP). The unpacked folder is then the copy.
    #[serde(default)]
    pub extract: String,
    /// What the folder the game reads must hold once the copy is there (`default.xex`, `Media`).
    #[serde(skip)]
    pub contains: Vec<String>,
    /// A second file it needs beside the copy: the game's update (a title update package, say).
    #[serde(default)]
    pub update: Option<Extra>,
    /// Takes an Xbox 360 title update or DLC package with the game's title ID: any input but the
    /// game's own copy (an input for the game's title update, say).
    #[serde(skip)]
    pub takes_extras: bool,
}

fn sha256_file(p: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut f = std::fs::File::open(p)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// A file the game needs along with the player's copy, like its update, and where it goes.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Extra {
    /// A folder inside the game's folder it goes in (`game/Content`).
    #[serde(default)]
    pub into: String,
    /// Said when asking for it.
    #[serde(default)]
    pub label: String,
    /// "file", "folder" or "file or folder".
    #[serde(default)]
    pub accepts: String,
    /// The game plays without it.
    #[serde(default)]
    pub optional: bool,
    /// The name it must have there (it's put in under this name).
    #[serde(default)]
    pub name: String,
    /// The one known file: checked when it's picked.
    #[serde(default)]
    pub sha256: String,
}

impl Extra {
    fn dir(&self, install: &Path) -> Option<PathBuf> {
        let into = self.into.trim().replace('\\', "/");
        let into = into.trim_matches('/');
        if into.is_empty() || into.contains(':') || into.split('/').any(|c| c == "..") {
            return None;
        }
        Some(if into == "." { install.to_path_buf() } else { install.join(into) })
    }

    pub fn wants_folder(&self) -> bool {
        self.accepts.to_ascii_lowercase().contains("folder")
    }

    pub fn wants_file(&self) -> bool {
        let a = self.accepts.to_ascii_lowercase();
        a.is_empty() || a.contains("file")
    }

    /// Whether this is the file asked for. Err says why not.
    pub fn check(&self, p: &Path) -> Result<(), String> {
        if p.is_dir() {
            if !self.wants_folder() {
                return Err("It needs the update's file, not a folder.".into());
            }
            return Ok(());
        }
        if !p.is_file() {
            return Err("That file isn't there anymore.".into());
        }
        if !self.wants_file() {
            return Err("It needs the update's folder, not a file.".into());
        }
        let sha = self.sha256.trim().to_ascii_lowercase();
        if !sha.is_empty() {
            let got = sha256_file(p).map_err(|e| format!("Couldn't read it: {e}"))?;
            if got != sha {
                return Err("That isn't the update this recomp needs. Use the one its page names, unchanged.".into());
            }
            return Ok(());
        }
        let name = self.name.trim();
        if !name.is_empty() && !p.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case(name)).unwrap_or(false) {
            return Err(format!("That isn't the update this recomp needs. Its file is named {name}."));
        }
        Ok(())
    }

    /// Already where the game reads it (put there by the player).
    pub fn in_place(&self, install: &Path) -> Option<PathBuf> {
        let dir = self.dir(install)?;
        let name = self.name.trim();
        if !name.is_empty() {
            let p = dir.join(name);
            return p.exists().then_some(p);
        }
        std::fs::read_dir(&dir).ok()?.flatten().next().map(|_| dir)
    }

    /// Puts it where the game reads it: a file as a hard link (or a copy on another drive), a
    /// folder's contents the same way. What's already there stays. Answers what it put there, so a
    /// file its setup step then refuses can be taken out again (unplace).
    pub fn place(&self, install: &Path, from: &Path) -> std::io::Result<Vec<PathBuf>> {
        all_or_none(|placed| self.place_each(install, from, placed))
    }

    fn place_each(&self, install: &Path, from: &Path, placed: &mut Vec<PathBuf>) -> std::io::Result<()> {
        let Some(dir) = self.dir(install) else { return Ok(()) };
        if dir == from {
            return Ok(());
        }
        std::fs::create_dir_all(&dir)?;
        let items: Vec<PathBuf> = if from.is_dir() { std::fs::read_dir(from)?.flatten().map(|e| e.path()).collect() } else { vec![from.to_path_buf()] };
        let single = !from.is_dir();
        for f in items {
            let Some(n) = f.file_name() else { continue };
            let name = self.name.trim();
            let to = if single && !name.is_empty() && !name.contains(['/', '\\']) { dir.join(name) } else { dir.join(n) };
            // An empty folder the release came with (targets/exefs, say) is a place for it, not
            // something already there.
            if empty_dir(&to) {
                let _ = std::fs::remove_dir(&to);
            }
            // A link to a dump the player moved or deleted points nowhere: placed again. What's
            // really there stays.
            if dead_link(&to) {
                remove_link(&to)?;
            }
            if to.symlink_metadata().is_ok() {
                continue;
            }
            if f.is_dir() {
                link_dir(&f, &to)?;
            } else if std::fs::hard_link(&f, &to).is_err() {
                copy_checked(&f, &to)?;
            }
            placed.push(to);
        }
        Ok(())
    }
}

/// Files put in the game's folder, or none of them when one fails: one left there would be taken
/// for the game's own the next time.
fn all_or_none(put: impl FnOnce(&mut Vec<PathBuf>) -> std::io::Result<()>) -> std::io::Result<Vec<PathBuf>> {
    let mut placed = Vec::new();
    let done = put(&mut placed);
    if done.is_err() {
        unplace(&placed);
    }
    done.map(|()| placed)
}

/// Takes out what `Extra::place` put in the game's folder: its links and the files it linked or
/// copied, never what a link points at.
pub fn unplace(placed: &[PathBuf]) {
    for p in placed {
        let _ = remove_link(p);
    }
}

fn iso() -> String {
    "iso".into()
}

/// How to tell it's the right game: a file in the folder, or on the disc image.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Check {
    /// In a folder.
    #[serde(default)]
    pub file: String,
    /// On an Xbox 360 disc image.
    #[serde(default)]
    pub xdvdfs: String,
    /// On a PlayStation 2 (or any ISO 9660) disc image, in its top folder.
    #[serde(default)]
    pub iso9660: String,
    /// A Nintendo Switch or Switch 2 `.nup` package's build ID (hex, at least 8 digits; a prefix is fine),
    /// read from its newest title's `exefs/main`. A folder with `exefs/main` is read the same way.
    #[serde(default)]
    pub nup_build_id: String,
    /// An N64 ROM's region: the country letters it may have (`E` for USA).
    #[serde(default)]
    pub n64_region: String,
    /// An N64 ROM's game: the two letters of its cartridge ID (`GE` for GoldenEye 007).
    #[serde(default)]
    pub n64_id: String,
    /// An N64 ROM's revision (1 for a v1.1 release), when the recomp reads one revision only.
    #[serde(default)]
    pub n64_rev: Option<u8>,
    /// The disc or cartridge IDs it reads (`GZ2E01`, or `GZ2` for every region): a GameCube or
    /// Wii disc's, an N64, DS or Game Boy Advance cartridge's game code, a 3DS game's title ID,
    /// a PlayStation disc's serial (crate::roms::copy_id).
    #[serde(default)]
    pub ids: Vec<String>,
    /// Exact CFBundleIdentifier values for an installed Mac application folder.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mac_bundle_ids: Vec<String>,
}

impl Check {
    /// Nothing to check.
    pub fn is_empty(&self) -> bool {
        self.file.is_empty() && self.xdvdfs.is_empty() && self.iso9660.is_empty() && self.nup_build_id.is_empty() && self.n64_region.is_empty() && self.n64_id.is_empty() && self.n64_rev.is_none() && self.ids.is_empty() && self.mac_bundle_ids.is_empty()
    }
}

impl GameCopy {
    /// Whether anything about the copy is actually checked (a file in it, an id, a known dump), so
    /// "it checks out" means something; otherwise the copy only has to be there.
    pub fn checks_anything(&self) -> bool {
        !self.check.is_empty() || !self.dumps.is_empty()
    }

    /// `checks_anything` for this copy. A Switch NSP, XCI, NSZ or XCZ (not a .nup by its content)
    /// isn't read for its build, so `nup_build_id` says nothing about it, and `ids` only do when
    /// its title ID could be read: one with neither is only there, not checked.
    pub fn checks_copy(&self, p: &Path) -> bool {
        let unread_build = !p.is_dir() && crate::roms::is_switch_dump(p) && !nup::is_package(p);
        if !unread_build {
            return self.checks_anything();
        }
        let id_read = !self.check.ids.is_empty() && crate::roms::copy_id(p).is_some();
        let mut others = self.check.clone();
        others.nup_build_id.clear();
        others.ids.clear();
        id_read || !others.is_empty() || !self.dumps.is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Start {
    /// The program to start, first one that exists (relative to the game's folder).
    pub program: Vec<String>,
    #[serde(default)]
    pub args: Vec<String>,
    /// Environment variables for the game, such as SDL hints. Paths fill in like everywhere else.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// What Play opens (see Opens). With a `games` list, each game's own line counts instead. Left
    /// out of the profile when there's none.
    #[serde(default, deserialize_with = "opens_lenient", skip_serializing_if = "Option::is_none")]
    pub opens: Option<Opens>,
}

/// What a player sees after pressing Play, once Easy Setup is done: a file's `opens`. Only what the
/// developer says; the launcher never works it out or checks it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Opens {
    /// The game itself, also when the project's launcher runs without showing its window.
    Game,
    /// The project's own launcher window.
    Launcher,
}

impl Opens {
    /// What one page says for several games: the launcher's window when any of them opens it, the
    /// game only when every one says so, else nothing.
    pub fn of_all(lines: &[Option<Opens>]) -> Option<Opens> {
        if lines.contains(&Some(Opens::Launcher)) {
            return Some(Opens::Launcher);
        }
        let all_say_game = !lines.is_empty() && lines.iter().all(|l| *l == Some(Opens::Game));
        all_say_game.then_some(Opens::Game)
    }
}

/// `opens` as written. Anything this launcher doesn't know counts as no line, so a word added later
/// never costs an older launcher the rest of the file.
pub fn opens_lenient<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Opens>, D::Error> {
    let v = Value::deserialize(d)?;
    Ok(match v.as_str() {
        Some("game") => Some(Opens::Game),
        Some("launcher") => Some(Opens::Launcher),
        _ => None,
    })
}

/// A path, used when `if` (another path) exists, or always without one.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Place {
    pub path: String,
    #[serde(default, rename = "if")]
    pub when: String,
}

/// A settings file the game reads.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Config {
    /// A name settings refer to ("main" when there's one).
    #[serde(default = "main")]
    pub id: String,
    /// "toml", "ini" or "json".
    pub format: String,
    /// Where it is: the first place that applies.
    pub file: Vec<Place>,
    /// The key that holds where the player's copy of the game is.
    #[serde(default)]
    pub game_path: String,
    /// Set when missing (what the game needs to run right).
    #[serde(default)]
    pub ensure: BTreeMap<String, String>,
    /// Set every time.
    #[serde(default)]
    pub always: BTreeMap<String, String>,
    /// Set when the file is new.
    #[serde(default)]
    pub new: BTreeMap<String, Lines>,
    /// The file with changes that aren't saved yet (profile_changes.rs), never read from a manifest.
    #[serde(skip)]
    unsaved: Option<File>,
}

/// What `new` sets a key to: one value. Only a plugin's program can have more (plugin_setup.rs), for
/// an INI key it reads more than once, with a line for each.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(from = "String")]
pub struct Lines(pub Vec<String>);

impl From<String> for Lines {
    fn from(value: String) -> Self {
        Lines(vec![value])
    }
}

/// A line break in an INI key or value would write a line of its own into the file.
pub(crate) fn breaks_line(s: &str) -> bool {
    s.contains(['\n', '\r'])
}

fn main() -> String {
    "main".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Setting {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub help: String,
    /// "main" (a settings file's id) or "args" (passed when the game starts).
    #[serde(default = "main", rename = "in")]
    pub target: String,
    /// What it can be set to. A slider has none.
    #[serde(default)]
    pub choices: Vec<Choice>,
    /// The game's own values for keys the file doesn't have yet.
    #[serde(default)]
    pub defaults: BTreeMap<String, String>,
    /// Only when these keys have these values (otherwise shown greyed out).
    #[serde(default)]
    pub when: BTreeMap<String, String>,
    /// The heading it's shown under ("Controls"). Settings keep their order: a heading shows where
    /// the group changes from one setting to the next.
    #[serde(default)]
    pub group: String,
    /// Hidden until the player presses Show Advanced Options (its value stays as it is).
    #[serde(default)]
    pub advanced: bool,
    /// A number on a slider instead of choices.
    #[serde(default)]
    pub slider: Option<Slider>,
    /// For a slider on the command line ("in": "args"): its arguments, with {value} for the number.
    #[serde(default)]
    pub args: Vec<String>,
    /// Key bindings instead of choices: the game's actions and the keys each one is on.
    #[serde(default)]
    pub bindings: Option<Bindings>,
    /// The launcher's own last choice, Match My Screen, was added (with the size or shape it writes).
    #[serde(skip)]
    pub screen: Option<String>,
}

impl Setting {
    /// A key's value in the settings file, or the game's own one while the file doesn't have it.
    pub fn value_in(&self, f: &File, key: &str) -> Option<String> {
        f.get(key).or_else(|| self.defaults.get(key).cloned())
    }

    /// The first choice whose values are all in the settings file. The game writes them in its own
    /// way (`1.0` for `1`), so they're compared by what they mean.
    pub fn choice_in(&self, f: &File) -> Option<usize> {
        let set = |k: &str, v: &str| same(&self.value_in(f, k).unwrap_or_default(), v);
        self.choices.iter().position(|c| c.set.iter().all(|(k, v)| set(k, v)))
    }
}

/// Key bindings in a settings file, one key per action (`key.cross=Space`, same key rules as
/// "set"), several keys on one action joined with `separator` (`Escape|Return`).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Bindings {
    #[serde(default)]
    pub separator: String,
    /// Keys one action can have (2 when not said).
    #[serde(default)]
    pub max: usize,
    pub actions: Vec<BindAction>,
    /// The launcher's name for a key or button, to the name the game's file uses for it
    /// (`{"Return": "Enter"}`).
    #[serde(default)]
    pub names: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BindAction {
    pub label: String,
    pub key: String,
    /// It takes a controller button too.
    #[serde(default)]
    pub pad: bool,
}

/// Names a key or button goes by, the launcher's own first: a file that already uses one of the
/// others ("Enter", "Esc") gets that one.
const KEY_NAMES: &[&[&str]] = &[
    &["Return", "Enter"],
    &["Escape", "Esc"],
    &["Ctrl", "Control", "Ctl"],
    &["Space", "Spacebar", "Space Bar"],
    &["Backspace", "Back Space"],
    &["Delete", "Del"],
    &["Insert", "Ins"],
    &["Page Up", "PageUp", "PgUp"],
    &["Page Down", "PageDown", "PgDn"],
    &["Up", "Arrow Up", "ArrowUp", "Up Arrow", "UpArrow"],
    &["Down", "Arrow Down", "ArrowDown", "Down Arrow", "DownArrow"],
    &["Left", "Arrow Left", "ArrowLeft", "Left Arrow", "LeftArrow"],
    &["Right", "Arrow Right", "ArrowRight", "Right Arrow", "RightArrow"],
    &["Mouse Left", "Mouse1", "Mouse 1", "LMB", "Left Mouse", "MouseLeft", "Left Click"],
    &["Mouse Right", "Mouse2", "Mouse 2", "RMB", "Right Mouse", "MouseRight", "Right Click"],
    &["Mouse Middle", "Mouse3", "Mouse 3", "MMB", "Middle Mouse", "MouseMiddle", "Middle Click"],
    &["Mouse 4", "Mouse4", "Mouse Back", "XButton1", "Mouse X1"],
    &["Mouse 5", "Mouse5", "Mouse Forward", "XButton2", "Mouse X2"],
    &["Wheel Up", "Mouse Wheel Up", "MWheelUp", "WheelUp", "Scroll Up"],
    &["Wheel Down", "Mouse Wheel Down", "MWheelDown", "WheelDown", "Scroll Down"],
    &["A", "Cross"],
    &["B", "Circle"],
    &["X", "Square"],
    &["Y", "Triangle"],
    &["LB", "L1"],
    &["RB", "R1"],
    &["LT", "L2"],
    &["RT", "R2"],
    &["LS", "L3"],
    &["RS", "R3"],
    &["Back", "Select", "View", "Share", "Create"],
    &["Start", "Options", "Menu"],
    &["D-Pad Up", "DPad Up", "DPadUp"],
    &["D-Pad Down", "DPad Down", "DPadDown"],
    &["D-Pad Left", "DPad Left", "DPadLeft"],
    &["D-Pad Right", "DPad Right", "DPadRight"],
];

impl Bindings {
    pub fn max(&self) -> usize {
        if self.max == 0 {
            2
        } else {
            self.max.min(8)
        }
    }

    pub fn sep(&self) -> &str {
        if self.separator.is_empty() {
            "|"
        } else {
            &self.separator
        }
    }

    /// The keys in a value as written (`"Escape|Return"`, quotes or not), in their order.
    pub fn split(&self, v: &str) -> Vec<String> {
        let v = v.trim();
        let v = if v.len() >= 2 && (v.starts_with('"') && v.ends_with('"') || v.starts_with('\'') && v.ends_with('\'')) { &v[1..v.len() - 1] } else { v };
        v.split(self.sep()).map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect()
    }

    /// The name a key is written under: the profile's own name for it, else the one this file
    /// already uses for that key, else the launcher's.
    pub fn file_name(&self, name: &str, present: &[String]) -> String {
        let group: Vec<&str> = KEY_NAMES.iter().find(|g| g.iter().any(|n| n.eq_ignore_ascii_case(name))).map(|g| g.to_vec()).unwrap_or_else(|| vec![name]);
        let mut tries = vec![name];
        tries.extend(group.iter().copied().filter(|n| !n.eq_ignore_ascii_case(name)));
        for n in &tries {
            if let Some(v) = self.names.iter().find(|(k, _)| k.eq_ignore_ascii_case(n)).map(|(_, v)| v.trim()).filter(|v| !v.is_empty()) {
                return v.to_string();
            }
        }
        for n in &tries {
            if let Some(p) = present.iter().find(|p| p.eq_ignore_ascii_case(n)) {
                return p.clone();
            }
        }
        name.to_string()
    }
}

/// A slider: the key it sets (Section/Key in a settings file, like "set"), its range and step, and
/// how the number is written (printf style: "%.2f", "%d"; "%g" when not said).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Slider {
    #[serde(default)]
    pub key: String,
    pub min: f64,
    pub max: f64,
    #[serde(default)]
    pub step: f64,
    #[serde(default)]
    pub format: String,
    /// The same as the setting's "args", for a slider on the command line.
    #[serde(default)]
    pub args: Vec<String>,
}

/// A group of settings, by the name they use in "group". `advanced`: the whole group is hidden
/// until the player shows advanced options.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Group {
    pub id: String,
    #[serde(default)]
    pub advanced: bool,
}

impl Slider {
    /// The step it moves by (a hundredth of the range when it doesn't say).
    pub fn step(&self) -> f64 {
        if self.step > 0.0 && self.step.is_finite() {
            self.step
        } else if self.max > self.min {
            (self.max - self.min) / 100.0
        } else {
            1.0
        }
    }

    /// Digits after the point in its step (and its ends), so 0.1 + 0.2 stays 0.3.
    fn places(&self) -> usize {
        let p = |x: f64| {
            let s = format!("{x}");
            s.split_once('.').map(|(_, d)| d.len()).unwrap_or(0).min(10)
        };
        p(self.step()).max(p(self.min)).max(p(self.max))
    }

    /// A number the player moved it to: on a step, inside its ends.
    pub fn snap(&self, v: f64) -> f64 {
        let (lo, hi) = if self.min <= self.max { (self.min, self.max) } else { (self.max, self.min) };
        let st = self.step();
        let n = ((v.clamp(lo, hi) - lo) / st).round();
        let x = (lo + n * st).clamp(lo, hi);
        let m = 10f64.powi(self.places() as i32);
        (x * m).round() / m
    }

    /// The number written its way (printf style).
    pub fn text(&self, v: f64) -> String {
        printf(if self.format.trim().is_empty() { "%g" } else { self.format.trim() }, v)
    }

    /// The text in its file as the player sees it: written its way when that's the same number,
    /// else as it is. Nothing is rounded to another number.
    fn shown(&self, text: &str) -> String {
        let Ok(v) = text.parse::<f64>() else { return text.to_string() };
        let written = self.text(v);
        if same(&written, text) {
            return written;
        }
        true_digits(text)
    }
}

/// A number in a printf-style format: %d, %i, %f, %.2f, %g, %.3g, %e, with text around it ("%.1fx").
pub fn printf(fmt: &str, v: f64) -> String {
    let re = regex_lite::Regex::new(r"%([+]?)(?:\.(\d+))?([dfgieFGE])").unwrap();
    let Some(c) = re.captures(fmt) else { return gfmt(v, 6) };
    let plus = !c[1].is_empty();
    let prec = c.get(2).and_then(|m| m.as_str().parse::<usize>().ok());
    let body = match &c[3] {
        "d" | "i" => format!("{}", v.round() as i64),
        "f" | "F" => format!("{:.*}", prec.unwrap_or(6).min(12), v),
        "e" | "E" => format!("{:.*e}", prec.unwrap_or(6).min(12), v),
        _ => gfmt(v, prec.unwrap_or(6).clamp(1, 17)),
    };
    let body = if plus && v >= 0.0 { format!("+{body}") } else { body };
    let m = c.get(0).unwrap();
    format!("{}{}{}", &fmt[..m.start()], body, &fmt[m.end()..]).replace("%%", "%")
}

/// C's %g: `sig` significant digits, trailing zeros left off.
fn gfmt(v: f64, sig: usize) -> String {
    if v == 0.0 || !v.is_finite() {
        return if v.is_finite() { "0".into() } else { format!("{v}") };
    }
    let exp = v.abs().log10().floor() as i32;
    if exp < -4 || exp >= sig as i32 {
        let s = format!("{:.*e}", sig.saturating_sub(1), v);
        // 1.500000e3 -> 1.5e+03, as C writes it.
        let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
        let m = if m.contains('.') { m.trim_end_matches('0').trim_end_matches('.') } else { m };
        let e: i32 = e.parse().unwrap_or(0);
        return format!("{m}e{}{:02}", if e < 0 { '-' } else { '+' }, e.abs());
    }
    let decimals = (sig as i32 - 1 - exp).max(0) as usize;
    let s = format!("{:.*}", decimals, v);
    if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Choice {
    pub label: String,
    #[serde(default)]
    pub set: BTreeMap<String, String>,
    #[serde(default)]
    pub args: Vec<String>,
}

/// A button: open a folder, or clear one.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Action {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub help: String,
    #[serde(default)]
    pub open: String,
    #[serde(default)]
    pub clear: String,
}

// ---------- finding a profile ----------

/// The docs' examples, for tests: as the catalog carries a release's own file.
#[cfg(test)]
const FIFA: &str = include_str!("../../docs/examples/fifawc14.json");
#[cfg(test)]
const STREETBALL: &str = include_str!("../../docs/examples/streetball.json");
#[cfg(test)]
const ACHIEVEMENTS: &str = include_str!("../../docs/examples/achievements.json");
#[cfg(test)]
fn as_release(text: &str) -> Value {
    serde_json::json!({ "tag": "v1", "launcher_from": "release", "launcher": serde_json::from_str::<Value>(text).unwrap() })
}

/// Whose a game's profile is. Only the project's own file is credited to the project (the Easy
/// Setup tag, Launcher Support's "from the project"); ours is a profile the store turned on by hand
/// for a game that needs it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Origin {
    #[default]
    None,
    /// The installed release's own file (in its folder, or inside its AppImage).
    Folder,
    /// The catalog's copy of the file in the release players get (`launcher_from: "release"`).
    Release,
    /// Our profile, turned on for this game by hand (the catalog's `ours`), on its own.
    Ours,
}

impl Origin {
    /// The project's own file.
    pub fn project(self) -> bool {
        matches!(self, Origin::Folder | Origin::Release)
    }

    /// The project's file or ours sets the game up. Not so with only ours' mods parts, on a release
    /// ours isn't pinned to (Origin::None): the game is then as it would be with no profile, but for
    /// its Mods tab.
    pub fn sets_up(self) -> bool {
        self != Origin::None
    }
}

/// The profile for a game, for one release of it: `tag` is the installed release's tag, or ""
/// before install (then it's the release the catalog would install, its `tag`).
///
/// The project's own file comes first: the installed folder's (or its AppImage's), else the
/// catalog's copy of the file in the release players get, but only for that same release, never
/// another version's. Our own profile (the catalog's `ours`) applies to the release it's pinned to:
/// on its own when the project has no file, or filling only the parts the project's file lacks
/// entirely. For any other release only its mods parts apply, the same way (`ours_mods`). Neither:
/// no profile.
///
/// `build_os` is the system of the build it's for ("windows" for one played through Proton): a
/// project's file can be in one system's download only, and then counts for that build alone.
pub fn find(game_dir: &Path, tag: &str, entry: &Value, build_os: &str) -> Option<Profile> {
    // On Android a game is an app of its own: Android keeps its files out of every other app's
    // reach, so the launcher can't put the player's copy or any settings where the game reads
    // them. No game has a profile there (no Easy Setup, no Game Settings): Play opens the game,
    // and the game asks for what it needs itself.
    if cfg!(target_os = "android") {
        return None;
    }
    let mut p = find_as_written(game_dir, tag, entry, build_os)?;
    p.lift_game();
    to_apprun(&mut p, game_dir);
    Some(p)
}

/// The project's file as the list carries it, for what it says of the player's copy. That holds on a
/// phone too, where `find` has no profile because the launcher sets nothing up there.
pub fn listed(entry: &Value) -> Option<Profile> {
    let mut p: Profile = serde_json::from_value(entry.get("launcher")?.clone()).ok()?;
    p.lift_game();
    Some(p)
}

/// `find` for an installed game. Once the catalog has moved on to a newer release, the copies this
/// install kept of its own release's file (and of our profile pinned to it) stand in for the
/// catalog's, so a newer release coming out takes nothing away from it: it's still that release's
/// file, never another version's.
pub fn find_for(g: &crate::library::Installed, entry: &Value) -> Option<Profile> {
    if g.is_program() {
        return of_program(g);
    }
    let build_os = crate::build_os(g);
    let file = kept_file(g, build_os).filter(|_| !same_release(&file_release(entry, build_os), &g.tag));
    let ours = g.ours_file.as_ref().filter(|_| !same_release(listed_release(entry), &g.tag));
    if g.tag.is_empty() || (file.is_none() && ours.is_none()) {
        return Some(find(&g.path, &g.tag, entry, build_os)?.kept_in(crate::saves::prefix_user(g)));
    }
    let mut kept = entry.clone();
    kept["tag"] = Value::String(g.tag.clone());
    if let Some(f) = file {
        put_back(&mut kept, f, &g.release_file_for);
    } else if !same_release(&file_release(entry, build_os), &g.tag) {
        // A newer release's file, which the installed release's tag above would otherwise pass off
        // as its own.
        kept["launcher"] = Value::Null;
        kept["launcher_for"] = Value::Null;
    }
    if let Some(o) = ours {
        kept["ours"] = with_current_mods(o, entry);
    }
    Some(find(&g.path, &g.tag, &kept, build_os)?.kept_in(crate::saves::prefix_user(g)))
}

/// A plugin's program has only the file in its folder: no catalog knows it.
fn of_program(g: &crate::library::Installed) -> Option<Profile> {
    // As in `find`.
    if cfg!(target_os = "android") {
        return None;
    }
    let mut p = installed_file(g)?.profile;
    p.origin = Origin::Folder;
    p.lift_game();
    to_apprun(&mut p, &g.path);
    Some(p.kept_in(crate::saves::prefix_user(g)))
}

/// A release file an install kept, back in the entry where it came from: `launcher`, or its system's
/// place in `launcher_for` (`only_for`). A Mac download's own file isn't held to `may_start_on`.
fn put_back(entry: &mut Value, file: &Value, only_for: &str) {
    if only_for.is_empty() {
        entry["launcher"] = file.clone();
        entry["launcher_from"] = Value::String("release".into());
        return;
    }
    entry["launcher"] = Value::Null;
    entry["launcher_for"] = serde_json::json!({ only_for: file });
    // The file is the installed release's, which the entry's `tag` now names: not the one that
    // system's newest build comes from.
    entry["linux_tag"] = Value::Null;
    entry["macos_tag"] = Value::Null;
}

/// The release file this install kept, when it's good for the build it has now: one kept for the
/// Windows build says nothing about the Linux build of the same release.
fn kept_file<'a>(g: &'a crate::library::Installed, build_os: &str) -> Option<&'a Value> {
    let file = g.release_file.as_ref()?;
    let shared = g.release_file_for.is_empty();
    let fits = if shared { may_start_on(file, build_os) } else { g.release_file_for == build_os };
    fits.then_some(file)
}

/// What an installed game keeps from the catalog for when a newer release is out: `release_file`,
/// `release_file_for` and `ours_file` of `library::Installed`.
#[derive(Debug, Clone, PartialEq)]
pub struct KeptCopies {
    pub release_file: Option<Value>,
    pub release_file_for: String,
    pub ours_file: Option<Value>,
}

/// What an installed game should keep from the catalog while it's at the game's own release: the
/// release's file and our profile pinned to it. None: nothing new to keep.
pub fn copies_to_keep(g: &crate::library::Installed, entry: &Value) -> Option<KeptCopies> {
    if g.tag.is_empty() {
        return None;
    }
    let had = KeptCopies { release_file: g.release_file.clone(), release_file_for: g.release_file_for.clone(), ours_file: g.ours_file.clone() };
    let mut keep = had.clone();
    let build_os = crate::build_os(g);
    if same_release(&file_release(entry, build_os), &g.tag) {
        let listed = catalog_file(entry, build_os);
        keep.release_file_for = listed.as_ref().map(|f| f.only_for.to_string()).unwrap_or_default();
        keep.release_file = listed.map(|f| f.file.clone());
    }
    if same_release(listed_release(entry), &g.tag) {
        keep.ours_file = entry.get("ours").filter(|o| same_release(o.get("tag").and_then(Value::as_str).unwrap_or(""), &g.tag)).cloned();
    }
    (keep != had).then_some(keep)
}

/// `find`'s choice, as the files are written (before the older `game` field is read as an input).
fn find_as_written(game_dir: &Path, tag: &str, entry: &Value, build_os: &str) -> Option<Profile> {
    // Before install, the release this build would be installed from (a Linux or Mac build can have
    // one of its own), as Install picks it: ours pinned to another release isn't this build's, before
    // install or after.
    let release = if tag.is_empty() { crate::catalog_tag_for(entry, build_os).unwrap_or_default() } else { tag.to_string() };
    let ours = ours_for(entry, &release);
    // Ours pinned to another release: only its mods parts, which are the game's, not one build's.
    let mods_only = if ours.is_none() { ours_mods(entry) } else { None };
    match (project_file(game_dir, tag, entry, build_os), ours, mods_only) {
        (Some((base, origin)), Some(ours), _) => with_ours(base, origin, &ours),
        (Some((base, origin)), None, Some(m)) => with_ours_mods(base, origin, &m),
        (Some((base, origin)), None, None) => from_value(base, origin),
        (None, Some(ours), _) => from_value(ours, Origin::Ours),
        (None, None, Some(m)) => mods_part(m),
        (None, None, None) => None,
    }
}

/// The parts of our profile that hold for every release of the game, also one it isn't pinned to:
/// how the game reads mods and where they're listed (`mods`), and where they go (`folders.mods`).
/// A release from before the game read mods gets a Mods tab too, unless its own file says
/// `"mods": false`: which releases read mods isn't data the catalog has. None when ours has no `mods`.
fn ours_mods(entry: &Value) -> Option<Value> {
    let profile = entry.get("ours")?.get("profile").filter(|v| v.get("format").and_then(Value::as_u64) == Some(1))?;
    let mods = profile.get("mods").filter(|m| m.is_object())?;
    let mut out = serde_json::json!({ "format": 1, "mods": mods });
    if let Some(place) = profile.get("folders").and_then(|f| f.get("mods")) {
        out["folders"] = serde_json::json!({ "mods": place });
    }
    Some(out)
}

/// Ours' mods parts (`ours_mods`) on a release's own file, for a release ours isn't pinned to. A file
/// with `mods` of its own keeps it, and gets only the keys inside it that it leaves out (fill_mods):
/// its loader decides where mods go, so ours' folder stays out, and `"mods": false` keeps all of ours
/// out. A file with no `mods` gets ours' `mods` and its folder, as one.
fn with_ours_mods(mut base: Value, origin: Origin, m: &Value) -> Option<Profile> {
    let mut filled = vec![];
    if let (Some(b), Some(o)) = (base.as_object_mut(), m.as_object()) {
        if b.contains_key("mods") {
            fill_mods(b, o, &mut filled);
        } else {
            add_mods(b, o, &mut filled);
        }
    }
    let mut p = from_value(base, origin)?;
    p.ours_parts = filled;
    Some(p)
}

/// Ours' `mods` into a file that has none, with ours' mods folder in its `folders`, beside the ones
/// it names. A mods folder the file names itself stays.
fn add_mods(base: &mut serde_json::Map<String, Value>, ours: &serde_json::Map<String, Value>, filled: &mut Vec<String>) {
    let Some(mods) = ours.get("mods") else { return };
    base.insert("mods".into(), mods.clone());
    filled.push("mods".into());
    let Some(place) = ours.get("folders").and_then(|f| f.get("mods")) else { return };
    let folders = base.entry("folders").or_insert_with(|| serde_json::json!({}));
    let Some(folders) = folders.as_object_mut().filter(|f| !f.contains_key("mods")) else { return };
    folders.insert("mods".into(), place.clone());
    filled.push("folders.mods".into());
}

/// A copy of ours this install kept from before ours had `mods`: the catalog's mods parts now, which
/// are the game's, not one release's (ours_mods). A kept copy with `mods` of its own keeps it.
fn with_current_mods(kept: &Value, entry: &Value) -> Value {
    let mut out = kept.clone();
    let Some(m) = ours_mods(entry) else { return out };
    let Some(profile) = out.get_mut("profile").and_then(Value::as_object_mut) else { return out };
    if profile.contains_key("mods") {
        return out;
    }
    if let Some(o) = m.as_object() {
        add_mods(profile, o, &mut vec![]);
    }
    out
}

/// Ours' mods parts on their own, for a release with no file of its own and ours pinned to another.
/// Nobody's setup (Origin::None): the game isn't credited to us, only its mods parts are.
fn mods_part(m: Value) -> Option<Profile> {
    let mut parts = vec!["mods".to_string()];
    if m.get("folders").is_some() {
        parts.push("folders.mods".into());
    }
    let mut p = from_value(m, Origin::None)?;
    p.ours_parts = parts;
    Some(p)
}

/// The project's own file for a build, as written: the installed folder's, else the catalog's copy
/// of the file in the release players get, when that's the installed release (`tag`, "" before install).
fn project_file(game_dir: &Path, tag: &str, entry: &Value, build_os: &str) -> Option<(Value, Origin)> {
    if let Some(owned) = release_profile(game_dir) {
        return Some((owned.raw, Origin::Folder));
    }
    let listed = catalog_file_at(entry, tag, build_os)?;
    if listed.file.get("format").and_then(Value::as_u64) != Some(1) {
        return None;
    }
    Some((listed.file.clone(), Origin::Release))
}

/// The catalog's copy of a project's own file.
pub(crate) struct CatalogFile<'a> {
    pub file: &'a Value,
    /// The release it was read from.
    pub release: String,
    /// The one system whose build it's for, "" when it's good for every system's.
    pub only_for: &'a str,
}

/// Whether a file made for every system can start anything in a build for `build_os`. The store sends
/// one out as soon as it names something besides a Windows program, so a Mac build can get a file with
/// only an .exe and an AppImage in it, and then a setup step that can't run. Only names that can
/// never run on a Mac count against it: one with no ending can be a Mac program. A Mac download's own
/// file isn't asked: its .exe can still stand for the Mac program of the same name (native_twin).
fn may_start_on(file: &Value, build_os: &str) -> bool {
    if build_os != "macos" {
        return true;
    }
    let listed = |part: &str| file.get(part).and_then(|p| p.get("program")).and_then(Value::as_array);
    let mut programs = ["start", "prepare"].into_iter().filter_map(listed).flatten().filter_map(Value::as_str).peekable();
    // It names no program at all: nothing says it's for another system.
    if programs.peek().is_none() {
        return true;
    }
    programs.any(|name| !never_on_a_mac(name))
}

/// A Windows program or an AppImage, by its name.
fn never_on_a_mac(name: &str) -> bool {
    let path = Path::new(name.trim());
    let appimage = path.extension().is_some_and(|x| x.eq_ignore_ascii_case("appimage"));
    appimage || crate::proton::is_windows_program(path)
}

/// The catalog's file made for every system (`launcher`), when a build for `build_os` can use it.
fn shared_file<'a>(entry: &'a Value, build_os: &str) -> Option<&'a Value> {
    entry.get("launcher").filter(|v| !v.is_null() && may_start_on(v, build_os))
}

/// The list as the window gets it: without the shared files a build for `build_os` can't use. The
/// window reads the copy a game asks for and its editions from `launcher` before install, and has
/// to see the same file Install does.
pub(crate) fn drop_unusable_files(cat: &mut Value, build_os: &str) {
    let apps = cat.get_mut("apps").and_then(Value::as_array_mut);
    for entry in apps.into_iter().flatten() {
        let unusable = entry.get("launcher").is_some_and(|file| !may_start_on(file, build_os));
        if unusable {
            entry["launcher"] = Value::Null;
        }
    }
}

/// The catalog's copy of the project's file for a build for `build_os`: `launcher`, good for every
/// system that can start something in it, else that build's own in `launcher_for`. The second is for
/// a project whose file isn't in every system's download: it would set up the wrong build anywhere
/// else, so a system without one of its own has none.
pub(crate) fn catalog_file<'a>(entry: &'a Value, build_os: &'a str) -> Option<CatalogFile<'a>> {
    if let Some(file) = shared_file(entry, build_os) {
        let from_release = entry.get("launcher_from").and_then(Value::as_str) == Some("release");
        return from_release.then(|| CatalogFile { file, release: listed_release(entry).into(), only_for: "" });
    }
    let file = entry.get("launcher_for")?.get(build_os).filter(|v| v.get("format").and_then(Value::as_u64) == Some(1))?;
    // A Linux or Mac build can come from a release of its own.
    let release = crate::catalog_tag_for(entry, build_os).unwrap_or_default();
    Some(CatalogFile { file, release, only_for: build_os })
}

/// `catalog_file`, only when it's from the release `tag` ("" for the listed one).
pub(crate) fn catalog_file_at<'a>(entry: &'a Value, tag: &str, build_os: &'a str) -> Option<CatalogFile<'a>> {
    catalog_file(entry, build_os).filter(|f| !f.release.is_empty() && (tag.is_empty() || same_release(tag, &f.release)))
}

/// The release the catalog lists, its `tag`.
fn listed_release(entry: &Value) -> &str {
    entry.get("tag").and_then(Value::as_str).unwrap_or("")
}

/// The release the catalog's answer about a build's file is for: the file's own, or with no file
/// the release that build comes from (that release has none). A file for every system (`launcher`)
/// is the listed release's, so its absence is too.
fn file_release(entry: &Value, build_os: &str) -> String {
    if let Some(f) = catalog_file(entry, build_os) {
        return f.release;
    }
    if shared_file(entry, build_os).is_some() {
        return listed_release(entry).into();
    }
    crate::catalog_tag_for(entry, build_os).unwrap_or_default()
}

/// The games the catalog's copy of an installed game's file lists (`games`): the copy it kept, else
/// the catalog's of its own release, never a newer one's. Apart from `find_for`, which gives nothing
/// on Android, where a recomp's games still show.
pub(crate) fn catalog_games(g: &crate::library::Installed, entry: &Value) -> Option<Value> {
    let build_os = crate::build_os(g);
    let file = kept_file(g, build_os).or_else(|| catalog_file_at(entry, &g.tag, build_os).map(|f| f.file))?;
    file.get("games").cloned()
}

/// The same release, as a tag is spelled on the release, in the catalog or on an install: give or
/// take a leading "v" (a game from the RecompLauncher backup was saved as 1.3.1 for the release
/// v1.3.1, and one imported from another launcher can be too). Compared exactly, such an install
/// lost the project's file and our profile both, and started its program with nothing.
fn same_release(a: &str, b: &str) -> bool {
    crate::same_tag(a, b)
}

/// Our profile for this game (the catalog's `ours`), when it's pinned to `release`.
fn ours_for(entry: &Value, release: &str) -> Option<Value> {
    let ours = entry.get("ours")?;
    let pinned = ours.get("tag").and_then(Value::as_str).unwrap_or("");
    if release.is_empty() || !same_release(pinned, release) {
        return None;
    }
    ours.get("profile").filter(|v| v.get("format").and_then(Value::as_u64) == Some(1)).cloned()
}

/// The project's file with ours filling in what it lacks entirely, one top-level part at a time, and
/// inside `mods` one key at a time.
fn with_ours(mut base: Value, origin: Origin, ours: &Value) -> Option<Profile> {
    let mut filled = vec![];
    if let (Some(b), Some(o)) = (base.as_object_mut(), ours.as_object()) {
        for (k, v) in o {
            // What it starts and the copy it takes decide what Easy Setup is: those stay the project's
            // own (or missing), never ours on top of their file, so Easy Setup is never credited to
            // them for our parts.
            if !b.contains_key(k) && !matches!(k.as_str(), "format" | "$schema" | "repo" | "start" | "game" | "inputs") {
                b.insert(k.clone(), v.clone());
                filled.push(k.clone());
            }
        }
        fill_mods(b, o, &mut filled);
    }
    let mut p = from_value(base, origin)?;
    p.ours_parts = filled;
    Some(p)
}

/// Inside `mods`, ours fills the keys the project's own `mods` leaves out (its `stores`, mostly).
/// Each key there stands alone; in `start` or `game` a part of ours under theirs would make a launch
/// nobody wrote. A project whose `mods` isn't an object (null, false) said no mods: ours stays out.
fn fill_mods(base: &mut serde_json::Map<String, Value>, ours: &serde_json::Map<String, Value>, filled: &mut Vec<String>) {
    let (Some(Value::Object(theirs)), Some(Value::Object(mine))) = (base.get_mut("mods"), ours.get("mods")) else { return };
    for (k, v) in mine {
        if theirs.contains_key(k) {
            continue;
        }
        theirs.insert(k.clone(), v.clone());
        filled.push(format!("mods.{k}"));
    }
}

fn from_value(v: Value, origin: Origin) -> Option<Profile> {
    let mut p: Profile = serde_json::from_value(v).ok()?;
    if p.format != 1 {
        return None;
    }
    p.origin = origin;
    Some(p)
}

/// An AppImage unpacked at install (on Linux every game plays from a plain folder) is gone, its
/// AppRun in its place: programs named `….AppImage` that aren't in the folder start the AppRun
/// instead. The one in a folder named after the AppImage first (a release with several), else the
/// one at the top.
pub(crate) fn to_apprun(p: &mut Profile, dir: &Path) {
    if dir.as_os_str().is_empty() {
        return;
    }
    let swap = |programs: &mut Vec<String>| {
        for prog in programs.iter_mut() {
            let named = Path::new(prog.as_str());
            let image = named.extension().map(|x| x.eq_ignore_ascii_case("appimage")).unwrap_or(false);
            if !image || dir.join(named).is_file() {
                continue;
            }
            let own = named.with_extension("").join("AppRun");
            if dir.join(&own).is_file() {
                *prog = own.to_string_lossy().replace('\\', "/");
            } else if dir.join("AppRun").is_file() {
                *prog = "AppRun".into();
            }
        }
    };
    if let Some(s) = p.start.as_mut() {
        swap(&mut s.program);
    }
    if let Some(pr) = p.prepare.as_mut() {
        swap(&mut pr.program);
    }
}

/// A program a profile names (`start.program`, `prepare.program`), as a path in the game's folder:
/// the file itself, or on a Mac a Game.app, as the program inside it its Info.plist names, the one
/// Play starts for a bundle anyway.
pub fn named_program(path: PathBuf) -> Option<PathBuf> {
    if path.is_file() {
        return Some(path);
    }
    let mac_app = crate::assets::os_now() == "macos" && crate::macos::is_bundle(&path);
    if !mac_app {
        return None;
    }
    crate::macos::bundle_executable(&path, crate::assets::arch_now())
}

/// Which of the programs a profile lists (`start.program`, `prepare.program`) runs, with its place
/// in the list. A release for every system lists one per system (`["Setup.cmd", "setup.sh"]`), so
/// of those in the folder the first made for the build here runs: a Windows one for a Windows
/// build (on Windows, or through Proton), any other for a native one. With none of that kind, the
/// first one there runs (a Windows program through Proton on Linux).
pub fn listed_program(install: &Path, names: &[String], windows_build: bool) -> Option<(usize, PathBuf)> {
    let found: Vec<(usize, PathBuf)> = names.iter().enumerate().filter_map(|(i, n)| named_program(install.join(n)).map(|p| (i, p))).collect();
    made_for_build(found, windows_build)
}

/// Of the listed programs found in a folder, in list order, the first made for the build (see
/// `listed_program`), else the first.
pub fn made_for_build<T>(found: Vec<(T, PathBuf)>, windows_build: bool) -> Option<(T, PathBuf)> {
    let made_for = found.iter().position(|(_, p)| crate::proton::is_windows_program(p) == windows_build).unwrap_or(0);
    found.into_iter().nth(made_for)
}

/// The native twin of a program a profile names, looked for in the folder that name points into.
/// A program in a subfolder (`Longshot/longshot`, built there by the setup step) must not match a
/// tool at the top of the release that shares its name (`longshot-builder`).
fn twin_beside(install: &Path, named: &str) -> Option<PathBuf> {
    let path = install.join(named);
    let folder = path.parent().unwrap_or(install);
    native_twin(folder, named)
}

/// A native build's program for the Windows one a game's setup names: the same name without its
/// Windows and processor parts. pd.i686.exe is pd.x86_64, not pd.pal.x86_64 (a build for another
/// region, with a word the Windows name doesn't have).
pub fn native_twin(dir: &Path, win: &str) -> Option<PathBuf> {
    const SKIP: [&str; 15] = ["exe", "i686", "i386", "x86", "x86_64", "x64", "amd64", "win32", "win64", "windows", "linux", "bin", "appimage", "sh", "64"];
    let words = |n: &str| -> Vec<String> { n.to_lowercase().split(['.', '_', '-', ' ']).filter(|w| !w.is_empty() && !SKIP.contains(w)).map(String::from).collect() };
    let want = words(Path::new(win).file_name()?.to_str()?);
    if want.is_empty() {
        return None;
    }
    let runnable = |p: &Path| -> bool {
        // Mac metadata sidecars can inherit run permission on an external drive.
        if crate::install::mac_metadata(p) {
            return false;
        }
        let n = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase();
        if [".dll", ".so", ".exe", ".txt", ".md", ".ini", ".cfg", ".json", ".pdb", ".zip", ".7z", ".dat", ".bin"].iter().any(|e| n.ends_with(e)) || n.contains(".so.") {
            return false;
        }
        if n.ends_with(".x86_64") || n.ends_with(".appimage") || n.ends_with(".sh") {
            return true;
        }
        // A program by its first bytes, not its run permission: on a drive formatted for Windows
        // (exFAT, NTFS) every file has that, so a Dusklight.log or Game.pck would pass, and zips
        // made on Windows drop it from real programs. An ELF, a script that says what runs it, or
        // on a Mac a program for this processor (as install::is_program judges one).
        let mut head = [0u8; 4];
        if std::fs::File::open(p).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_err() {
            return false;
        }
        if &head == b"\x7fELF" || head.starts_with(b"#!") {
            return true;
        }
        if crate::assets::os_now() != "macos" {
            return false;
        }
        let here = if crate::assets::arch_now() == "arm64" { "arm64" } else { "x64" };
        crate::macos::is_executable(p, here)
    };
    let mut best: Option<(usize, usize, PathBuf)> = None;
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        if !p.is_file() || !runnable(&p) {
            continue;
        }
        let name = p.file_name()?.to_string_lossy().to_string();
        let have = words(&name);
        if !want.iter().all(|w| have.contains(w)) {
            continue;
        }
        let extra = have.iter().filter(|w| !want.contains(w)).count();
        if best.as_ref().map(|(x, l, _)| (extra, name.len()) < (*x, *l)).unwrap_or(true) {
            best = Some((extra, name.len(), p));
        }
    }
    best.map(|(_, _, p)| p)
}

/// A .NET app host on Linux finds the runtime only where .NET put it system-wide. When the
/// player's runtime lives elsewhere (~/.dotnet, a folder it downloaded) the host stops at once
/// with "You must install .NET". A release's own start script finds that runtime and sets
/// DOTNET_ROOT before starting the host, so when a game's profile resolves to such a host, Play
/// starts the script instead.
fn through_start_script(host: PathBuf) -> PathBuf {
    if !cfg!(target_os = "linux") {
        return host;
    }
    let Some(dir) = host.parent() else { return host };
    let Some(name) = host.file_name().map(|n| n.to_string_lossy().to_string()) else { return host };
    if !dir.join(format!("{name}.runtimeconfig.json")).is_file() {
        return host;
    }
    crate::linux_twin(&host).unwrap_or(host)
}

/// A release-owned profile and its source, shared with Developer tools.
pub(crate) struct ReleaseProfile {
    pub profile: Profile,
    pub raw: Value,
    pub location: String,
    pub embedded: bool,
}

/// Rewrite AppImage program entries to the actual container's name. All paths
/// still resolve from the install directory, never from a temporary mount.
fn bind_image(raw: &mut Value, image: &Path) -> Option<()> {
    let name = image.file_name()?.to_str()?;
    for field in ["start", "prepare"] {
        if let Some(programs) = raw.get_mut(field).and_then(|v| v.get_mut("program")).and_then(Value::as_array_mut) {
            for program in programs {
                if program.as_str().and_then(|s| Path::new(s).extension()).and_then(|s| s.to_str())
                    .map(|s| s.eq_ignore_ascii_case("appimage")) == Some(true)
                {
                    *program = Value::String(name.to_string());
                }
            }
        }
    }
    Some(())
}

/// JSON bytes without the UTF-8 byte order mark some Windows editors put in front. The mark belongs
/// to the encoding and JSON doesn't allow it, so a recomplauncher.json saved that way would fail to
/// parse and the game would lose its launcher support.
pub(crate) fn without_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)
}

/// A recomplauncher.json, or another JSON file a person may have saved, read from bytes, BOM or not.
pub(crate) fn parse_json_bytes(bytes: &[u8]) -> Option<Value> {
    serde_json::from_slice(without_bom(bytes)).ok()
}

/// How a recomplauncher.json is read: as the standard says, or as a plugin's program has it.
pub(crate) type Reader = fn(&Value) -> serde_json::Result<Profile>;

pub(crate) fn read_standard(raw: &Value) -> serde_json::Result<Profile> {
    Profile::deserialize(raw)
}

/// The reader for the file in this install's folder.
pub(crate) fn reader_for(g: &crate::library::Installed) -> Reader {
    if g.is_program() { crate::plugin_setup::read } else { read_standard }
}

/// The file in an install's own folder.
pub(crate) fn installed_file(g: &crate::library::Installed) -> Option<ReleaseProfile> {
    profile_in(&g.path, reader_for(g))
}

/// A release's own file.
pub(crate) fn release_profile(dir: &Path) -> Option<ReleaseProfile> {
    profile_in(dir, read_standard)
}

/// Embedded metadata belongs to the installed image and wins over a stale
/// sidecar. Unsupported, missing or unreadable metadata keeps the old fallback.
fn profile_in(dir: &Path, read: Reader) -> Option<ReleaseProfile> {
    if dir.as_os_str().is_empty() {
        return None;
    }
    let parse = |bytes: &[u8], image: Option<&Path>| -> Option<ReleaseProfile> {
        let mut raw = parse_json_bytes(bytes)?;
        if let Some(image) = image {
            bind_image(&mut raw, image)?;
        }
        let profile = read(&raw).ok()?;
        if profile.format != 1 {
            return None;
        }
        Some(ReleaseProfile {
            profile,
            raw,
            embedded: image.is_some(),
            location: image.map(|p| format!("{}!/recomplauncher.json", p.display()))
                .unwrap_or_else(|| dir.join(crate::appimage::MANIFEST).display().to_string()),
        })
    };
    if let Some(image) = crate::appimage::installed_image(dir) {
        if let Some(owned) = crate::appimage::manifest(&image).ok().and_then(|b| parse(&b, Some(&image))) {
            return Some(owned);
        }
    }
    let bytes = std::fs::read(dir.join(crate::appimage::MANIFEST)).ok()?;
    parse(&bytes, None)
}

/// Why the launcher skips the recomplauncher.json in an install's folder, in plain words, where
/// installed_file found nothing to use. None when there is no file at all: that isn't a problem, the
/// launcher just sets the game up without one.
pub(crate) fn installed_file_problem(g: &crate::library::Installed) -> Option<String> {
    let bytes = release_file_bytes(&g.path)?;
    Some(if g.is_program() { program_file_problem(&bytes) } else { file_problem(without_bom(&bytes)) })
}

fn release_file_bytes(dir: &Path) -> Option<Vec<u8>> {
    if dir.as_os_str().is_empty() {
        return None;
    }
    let embedded = crate::appimage::installed_image(dir).and_then(|image| crate::appimage::manifest(&image).ok());
    embedded.or_else(|| std::fs::read(dir.join(crate::appimage::MANIFEST)).ok())
}

/// Whether the launcher can use these bytes as a recomplauncher.json. Err says what's wrong.
pub(crate) fn check_release_file(bytes: &[u8]) -> Result<(), String> {
    // Read the way release_profile reads the file once it's installed.
    if usable(bytes, read_standard) {
        return Ok(());
    }
    Err(file_problem(without_bom(bytes)))
}

/// The same for the file of a plugin's program.
pub(crate) fn check_program_file(bytes: &[u8]) -> Result<(), String> {
    if usable(bytes, crate::plugin_setup::read) {
        return Ok(());
    }
    Err(program_file_problem(bytes))
}

fn usable(bytes: &[u8], read: Reader) -> bool {
    parse_json_bytes(bytes).and_then(|v| read(&v).ok()).is_some_and(|p| p.format == 1)
}

/// What's wrong with a program's file: what its own parts are is no mistake there.
fn program_file_problem(bytes: &[u8]) -> String {
    let standard = parse_json_bytes(bytes).map(|v| crate::plugin_setup::standard_part(&v).to_string());
    file_problem(standard.as_deref().map_or(without_bom(bytes), str::as_bytes))
}

/// What's wrong with a recomplauncher.json the launcher can't use: the first thing, as the
/// developer would fix it ("config[0].file" should be a list).
fn file_problem(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let v = match serde_json::from_str::<Value>(&text) {
        Ok(v) => v,
        Err(e) => return format!("It isn't valid JSON (line {}, column {}).", e.line(), e.column()),
    };
    if v.get("format").and_then(Value::as_u64) != Some(1) {
        return "\"format\" has to be 1.".into();
    }
    let Err(e) = serde_json::from_str::<Profile>(&text) else {
        return "The launcher can't read it.".into();
    };
    let at = json_path_at(&text, e.line(), e.column());
    // serde_json ends its message with where it stopped; the path says that better.
    let full = e.to_string();
    let said = full.split(" at line ").next().unwrap_or(&full);
    let what = plain_type_error(said);
    if at.is_empty() {
        return format!("The file {what}.");
    }
    format!("\"{at}\" {what}.")
}

/// A serde message in the words of the format guide.
fn plain_type_error(said: &str) -> String {
    if let Some(field) = said.strip_prefix("missing field `").and_then(|s| s.split('`').next()) {
        return format!("needs \"{field}\"");
    }
    if let Some(value) = said.strip_prefix("unknown variant `").and_then(|s| s.split('`').next()) {
        return format!("can't be \"{value}\"");
    }
    let expected = said.rsplit("expected ").next().unwrap_or("");
    let kind = match expected {
        "a sequence" => "a list",
        "a string" => "text",
        "a boolean" => "true or false",
        "a map" => "an object, in { }",
        _ if expected.starts_with("struct ") => "an object, in { }",
        _ if expected.starts_with('u') || expected.starts_with('i') || expected.starts_with('f') => "a number",
        _ => return said.to_string(),
    };
    format!("should be {kind}")
}

/// The place in a JSON text where a parse stopped (serde_json's line and column), as a path like
/// config[0].file: the keys and list positions around it.
fn json_path_at(text: &str, line: usize, column: usize) -> String {
    enum Frame {
        Object { key: Option<String>, wants_key: bool },
        List { at: usize },
    }
    let start: usize = text.split('\n').take(line.saturating_sub(1)).map(|l| l.len() + 1).sum();
    let last = (start + column).saturating_sub(1).min(text.len());
    let bytes = text.as_bytes();
    let mut stack: Vec<Frame> = vec![];
    let mut i = 0;
    while i < last {
        match bytes[i] {
            b'"' => {
                let from = i + 1;
                i = from;
                while i < bytes.len() && bytes[i] != b'"' {
                    i += if bytes[i] == b'\\' { 2 } else { 1 };
                }
                if let Some(Frame::Object { key, wants_key: wants @ true }) = stack.last_mut() {
                    *key = Some(text[from..i.min(text.len())].to_string());
                    *wants = false;
                }
            }
            b'{' => stack.push(Frame::Object { key: None, wants_key: true }),
            b'[' => stack.push(Frame::List { at: 0 }),
            b'}' | b']' => {
                stack.pop();
            }
            b',' => match stack.last_mut() {
                Some(Frame::Object { key, wants_key }) => {
                    *key = None;
                    *wants_key = true;
                }
                Some(Frame::List { at }) => *at += 1,
                None => {}
            },
            _ => {}
        }
        i += 1;
    }
    // Stopped on an object's closing brace (a missing field): the error is about the whole object,
    // not its last key.
    if bytes.get(last) == Some(&b'}') {
        if let Some(Frame::Object { key, .. }) = stack.last_mut() {
            *key = None;
        }
    }
    let mut path = String::new();
    for frame in &stack {
        match frame {
            Frame::Object { key: Some(k), .. } if path.is_empty() => path.push_str(k),
            Frame::Object { key: Some(k), .. } => path.push_str(&format!(".{k}")),
            Frame::Object { key: None, .. } => {}
            Frame::List { at } => path.push_str(&format!("[{at}]")),
        }
    }
    path
}


// ---------- paths ----------

static PAD: std::sync::RwLock<&'static str> = std::sync::RwLock::new("xbox");

/// The kind of controller in use, for `{pad}`: "xbox" or "playstation".
pub fn set_pad(kind: &'static str) {
    *PAD.write().unwrap() = kind;
}

/// The controller kind `{pad}` stands for right now.
pub fn pad_now() -> &'static str {
    *PAD.read().unwrap()
}

/// What any environment variable's name looks like: letters, digits and _, not starting with a
/// digit, at most 64 characters.
pub fn env_name_shape(k: &str) -> bool {
    let mut c = k.chars();
    matches!(c.next(), Some(x) if x.is_ascii_alphabetic() || x == '_') && c.all(|x| x.is_ascii_alphanumeric() || x == '_') && k.len() <= 64
}

/// A name a game's environment may take: the right shape, and never one of the launcher's own or
/// the ones Windows and Linux need to find programs.
pub fn env_name_ok(k: &str) -> bool {
    env_name_shape(k)
        && !k.to_ascii_uppercase().starts_with("RECOMPLAUNCHER")
        && !matches!(k.to_ascii_uppercase().as_str(), "PATH" | "PATHEXT" | "SYSTEMROOT" | "WINDIR" | "COMSPEC" | "LD_PRELOAD" | "LD_LIBRARY_PATH" | "HOME" | "USERPROFILE" | "APPDATA" | "LOCALAPPDATA" | "TEMP" | "TMP")
}

thread_local! {
    /// Filling in for a Windows program that runs through Proton or Wine on Linux: the player's copy
    /// is given the way Windows programs name it there (Z:\run\media\...), and so are the prefix's
    /// own folders (C:\users\...).
    static WINE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// A Linux path as a Windows program running under Proton or Wine reads it.
pub fn wine_path(p: &str) -> String {
    if p.starts_with('/') {
        format!("Z:{}", p.replace('/', "\\"))
    } else {
        p.to_string()
    }
}

/// While it's alive, filling in is for a Windows program under Proton (when `on`).
pub struct WineFill(bool);
impl WineFill {
    pub fn new(on: bool) -> Self {
        WineFill(WINE.with(|w| w.replace(on)))
    }
}
impl Drop for WineFill {
    fn drop(&mut self) {
        WINE.with(|w| w.set(self.0));
    }
}

/// `{appdata}`: where this system keeps programs' own data, the folder SDL-based games save in
/// (AppData\\Roaming on Windows, Application Support on a Mac, ~/.local/share on Linux). One word
/// for all three, so a save copied on one system lands in the right place on another.
pub fn app_data() -> Option<PathBuf> {
    if cfg!(windows) {
        dirs::config_dir()
    } else if cfg!(target_os = "macos") {
        dirs::data_dir()
    } else {
        dirs::data_local_dir()
    }
}

/// The one folder a game keeps everything it writes in (saves, settings, caches), inside its own
/// folder: `{data}` in its recomplauncher.json, and RECOMPLAUNCHER_DATA when it starts. A name no
/// game uses: releases ship a `data` folder of their own (TotK's does), and 11 catalog games
/// already write or ship a top-level `userdata` (the same folder as `UserData` on Windows).
pub const DATA_DIR: &str = "recompdata";

/// `{data}` for a game in `install`.
pub fn data_dir(install: &Path) -> PathBuf {
    install.join(DATA_DIR)
}

/// Whether a path in a recomplauncher.json has a ".." part: it climbs out of {install} or {data}
/// ("{data}/../logs"), so it counts as outside them.
pub fn climbs(t: &str) -> bool {
    t.split(['/', '\\']).any(|part| part == "..")
}

/// Fills in {install}, {data}, {documents}, {appdata}, {local}, {config}, {home}, {game} and {pad}.
/// `user` (saves::prefix_user): a Windows game on Linux, whose user folders are the prefix's.
pub fn fill(t: &str, install: &Path, game: Option<&Path>, user: Option<&Path>) -> String {
    if !t.contains('{') {
        return t.to_string();
    }
    let own = t
        .replace("{pad}", &PAD.read().unwrap())
        .replace("{data}", &data_dir(install).to_string_lossy())
        .replace("{install}", &install.to_string_lossy());
    let folders = if crate::saves::names_user_folder(&own) { user_folders(user) } else { vec![] };
    let filled = folders.iter().fold(own, |t, (name, dir)| t.replace(name, dir));
    let copy = |g: &Path| if WINE.get() { wine_path(&g.to_string_lossy()) } else { g.to_string_lossy().to_string() };
    filled.replace("{game}", &game.map(copy).unwrap_or_default())
}

/// The user folders a setup file can name, where they are for one game: this PC's own, or the
/// prefix's. Those the way a Windows program names them while filling in is for one (WineFill).
fn user_folders(user: Option<&Path>) -> Vec<(&'static str, String)> {
    if let Some(user) = user {
        let named = |p: PathBuf| if WINE.get() { crate::proton::windows_path(&p, user) } else { p.to_string_lossy().to_string() };
        return crate::saves::prefix_folders(user).into_iter().map(|(name, dir)| (name, named(dir))).collect();
    }
    let s = |p: Option<PathBuf>| p.map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    vec![
        ("{documents}", s(documents())),
        ("{appdata}", s(app_data())),
        ("{local}", s(dirs::data_local_dir())),
        ("{config}", s(dirs::config_dir())),
        ("{home}", s(dirs::home_dir())),
    ]
}

/// The player's own Documents, by whatever name this PC gives it.
pub fn documents() -> Option<PathBuf> {
    dirs::document_dir().or_else(|| dirs::home_dir().map(|h| h.join("Documents")))
}

/// A path a setup file names, where it is on this PC: always as this PC names it, also while
/// filling in is for a Windows program.
pub fn path_in(t: &str, install: &Path, user: Option<&Path>) -> PathBuf {
    let _w = WineFill::new(false);
    // A Windows game's file can have Windows' own separators, which are part of a name on Linux.
    let t = if user.is_some() { t.replace('\\', "/") } else { t.to_string() };
    PathBuf::from(fill(&t, install, None, user))
}

/// A settings file that isn't where the profile says, found beside it: the same name in other
/// letter case (Linux tells them apart), or the one `*.cfg.json` a new version of the game writes
/// under another name, unless that's one of the profile's other settings files (`others`).
fn near_config(path: &Path, others: &[PathBuf]) -> Option<PathBuf> {
    let dir = path.parent()?;
    let want = path.file_name()?.to_string_lossy().to_lowercase();
    let entries: Vec<PathBuf> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
    if let Some(p) = entries.iter().find(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase() == want).unwrap_or(false)) {
        return Some(p.clone());
    }
    if want.ends_with(".cfg.json") {
        let cfgs: Vec<&PathBuf> = entries.iter().filter(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase().ends_with(".cfg.json")).unwrap_or(false) && !others.contains(p)).collect();
        if cfgs.len() == 1 {
            return Some(cfgs[0].clone());
        }
    }
    None
}

/// Whether Play starts this program through Proton: not a Windows script with a Linux one beside it.
pub(crate) fn plays_through_proton(exe: &Path) -> bool {
    crate::proton::needed_for(&crate::for_this_system(exe.to_path_buf()))
}

/// A real folder (not a link) with nothing in it.
fn empty_dir(p: &Path) -> bool {
    p.symlink_metadata().map(|m| m.is_dir() && !m.file_type().is_symlink()).unwrap_or(false) && std::fs::read_dir(p).map(|mut r| r.next().is_none()).unwrap_or(false)
}

/// A copy of the player's file into the game's folder (another drive, so no link), after checking
/// it fits: a big copy (a whole disc) that fills the drive halfway helps nobody.
fn copy_checked(from: &Path, to: &Path) -> std::io::Result<()> {
    let size = std::fs::metadata(from).map(|m| m.len()).unwrap_or(0);
    if let Some(free) = crate::manage::free_space(to.parent().unwrap_or(to)) {
        if free < size.saturating_add(64 << 20) {
            let gb = |b: u64| format!("{:.1} GB", b as f64 / 1_073_741_824.0);
            return Err(std::io::Error::other(format!(
                "Not enough space to copy {} ({}) into the game's folder: {} is free on that drive. Free some space, or keep your game files on the same drive as your library so they don't need copying.",
                from.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                gb(size),
                gb(free)
            )));
        }
    }
    std::fs::copy(from, to).map(|_| ())
}

/// The first place that applies: the first whose `if` exists, else the one without `if`. The entry
/// as written, its path not filled in.
fn applying<'a>(list: &'a [Place], install: &Path, user: Option<&Path>) -> Option<&'a Place> {
    list.iter().find(|p| p.when.is_empty() || path_in(&p.when, install, user).exists())
}

/// A `folders.game` entry as the folder a setup step builds into: not the player's copy, nor the
/// game's own folder. (One inside the game's own counts: a build from before the setup moved there
/// can still stand in for it.)
fn build_folder(entry: &Place, install: &Path, user: Option<&Path>) -> Option<PathBuf> {
    if entry.path.contains("{game}") {
        return None;
    }
    let dir = path_in(&entry.path, install, user);
    (dir.is_absolute() && dir != install).then_some(dir)
}

pub fn place(list: &[Place], install: &Path, user: Option<&Path>) -> Option<PathBuf> {
    applying(list, install, user).map(|p| path_in(&p.path, install, user))
}

// ---------- settings files ----------

/// A settings file, edited line by line so its comments and order stay as they are.
#[derive(Debug, Clone)]
pub struct File {
    path: PathBuf,
    format: String,
    lines: Vec<String>,
    json: serde_json::Map<String, Value>,
    pub existed: bool,
}

fn key_line(format: &str, key: &str) -> regex_lite::Regex {
    let k = regex_lite::escape(key);
    if format == "ini" {
        regex_lite::Regex::new(&format!(r"^(\s*{k}\s*=\s*)([^;#]*?)(\s*(?:[;#].*)?)$")).unwrap()
    } else {
        // A text can be in '...' or '''...''' too, and a path in it can have a space or a #.
        // A \" inside "..." is part of the text.
        regex_lite::Regex::new(&format!(r#"^(\s*{k}\s*=\s*)((?:'''.*?'''|"(?:\\.|[^"])*"|'[^']*'|[^#\s])*)(.*)$"#)).unwrap()
    }
}

impl File {
    pub fn open(path: PathBuf, format: &str) -> File {
        let text = std::fs::read_to_string(&path).ok();
        let existed = text.is_some();
        let text = text.unwrap_or_default();
        let json = if format == "json" { parse_json_bytes(text.as_bytes()).and_then(|v| v.as_object().cloned()).unwrap_or_default() } else { Default::default() };
        File { path, format: format.into(), lines: text.lines().map(|l| l.trim_end_matches('\r').to_string()).collect(), json, existed }
    }

    /// A key and the section it's in: `Graphics/Fullscreen` is `Fullscreen` under `[Graphics]` (INI
    /// sections, TOML tables). A plain key is looked for anywhere, as before.
    fn split<'a>(&self, key: &'a str) -> (Option<&'a str>, &'a str) {
        match key.split_once('/') {
            Some((sec, k)) if self.format != "json" && !sec.trim().is_empty() && !k.trim().is_empty() => (Some(sec.trim()), k.trim()),
            _ => (None, key),
        }
    }

    fn is_header(l: &str) -> Option<&str> {
        let t = l.trim();
        (t.starts_with('[') && !t.starts_with("[[") && t.contains(']')).then(|| t[1..t.find(']').unwrap()].trim())
    }

    /// The lines a key may be on: a section's (without its header), or the whole file.
    fn range(&self, sec: Option<&str>) -> Option<(usize, usize)> {
        let Some(sec) = sec else { return Some((0, self.lines.len())) };
        let ini = self.format == "ini";
        let start = self.lines.iter().position(|l| Self::is_header(l).map(|h| if ini { h.eq_ignore_ascii_case(sec) } else { h == sec }).unwrap_or(false))? + 1;
        let end = self.lines[start..].iter().position(|l| l.trim().starts_with('[')).map(|i| start + i).unwrap_or(self.lines.len());
        Some((start, end))
    }

    /// A setting's value as written (strings with their quotes).
    pub fn get(&self, key: &str) -> Option<String> {
        if self.format == "json" {
            // `CVars/gInternalResolution`: inside nested objects.
            let mut parts = key.split('/');
            let mut v = self.json.get(parts.next()?)?;
            for p in parts {
                v = v.get(p)?;
            }
            return Some(v.to_string());
        }
        let (sec, k) = self.split(key);
        let (a, b) = self.range(sec)?;
        let re = key_line(&self.format, k);
        self.lines[a..b].iter().find_map(|l| re.captures(l).map(|c| c[2].to_string()))
    }

    /// Takes a setting out of the file.
    fn remove(&mut self, key: &str) {
        if self.format == "json" {
            let (path, last) = key.rsplit_once('/').map_or((vec![], key), |(path, last)| (path.split('/').collect(), last));
            let within = path.iter().try_fold(&mut self.json, |obj, p| obj.get_mut(*p)?.as_object_mut());
            if let Some(obj) = within {
                obj.remove(last);
            }
            return;
        }
        let (sec, k) = self.split(key);
        let Some((a, b)) = self.range(sec) else { return };
        let re = key_line(&self.format, k);
        if let Some(i) = (a..b).find(|i| re.is_match(&self.lines[*i])) {
            self.lines.remove(i);
        }
    }

    pub fn set(&mut self, key: &str, value: &str) {
        if self.format == "json" {
            let v = serde_json::from_str::<Value>(value).unwrap_or(Value::String(value.into()));
            let parts: Vec<&str> = key.split('/').collect();
            let (last, path) = parts.split_last().unwrap();
            let mut obj = &mut self.json;
            for p in path {
                let e = obj.entry(p.to_string()).or_insert_with(|| Value::Object(Default::default()));
                if !e.is_object() {
                    *e = Value::Object(Default::default());
                }
                obj = e.as_object_mut().unwrap();
            }
            obj.insert(last.to_string(), v);
            return;
        }
        // Left out, like a name in `start.env` that isn't allowed.
        if self.format == "ini" && (breaks_line(key) || breaks_line(value)) {
            return;
        }
        let (sec, k) = self.split(key);
        let re = key_line(&self.format, k);
        if let Some((a, b)) = self.range(sec) {
            for l in self.lines[a..b].iter_mut() {
                if let Some(c) = re.captures(l) {
                    *l = format!("{}{}{}", &c[1], value, &c[3]);
                    return;
                }
            }
            // Written out but commented (`;VH_SCALE=2`, `# vsync = true`): that line, switched on, in its own style.
            let off = regex_lite::Regex::new(&format!(r"^\s*[;#]+\s*({}\s*=\s*)", regex_lite::escape(k))).unwrap();
            if let Some(i) = (a..b).find(|i| off.is_match(&self.lines[*i])) {
                let lead = off.captures(&self.lines[i]).map(|c| c[1].to_string()).unwrap_or_else(|| format!("{k} = "));
                self.lines[i] = format!("{lead}{value}");
                return;
            }
            // Not there yet: at the end of its section, or for a TOML top-level key, before the
            // first table (after it, the key would belong to that table).
            let at = if sec.is_none() && self.format == "toml" {
                self.lines.iter().position(|l| l.trim().starts_with('[')).unwrap_or(self.lines.len())
            } else {
                b
            };
            let at = (a..at).rev().find(|i| !self.lines[*i].trim().is_empty()).map(|i| i + 1).unwrap_or(a);
            let eq = self.eq_style();
            self.lines.insert(at, format!("{k}{eq}{value}"));
            return;
        }
        if self.lines.last().map(|l| !l.trim().is_empty()).unwrap_or(false) {
            self.lines.push(String::new());
        }
        let eq = self.eq_style();
        self.lines.push(format!("[{}]", sec.unwrap_or_default()));
        self.lines.push(format!("{k}{eq}{value}"));
    }

    /// One more line for an INI key that has one already, under its last.
    fn add(&mut self, key: &str, value: &str) {
        if breaks_line(key) || breaks_line(value) {
            return;
        }
        let (sec, k) = self.split(key);
        let re = key_line(&self.format, k);
        let Some((a, b)) = self.range(sec) else { return };
        let Some(last) = (a..b).rev().find(|i| re.is_match(&self.lines[*i])) else { return };
        let eq = self.eq_style();
        self.lines.insert(last + 1, format!("{k}{eq}{value}"));
    }

    /// How the file writes `=`: `key=value` or `key = value`, so a new line reads like the rest
    /// (some games don't trim the spaces). With no key to copy, INI gets `key=value` (every
    /// reader takes it) and TOML its usual `key = value`.
    fn eq_style(&self) -> &'static str {
        let re = regex_lite::Regex::new(r"^\s*[A-Za-z0-9_.\-]+(\s*)=(\s*)\S").unwrap();
        match self.lines.iter().find_map(|l| re.captures(l).map(|c| (c[1].is_empty(), c[2].is_empty()))) {
            Some((true, true)) => "=",
            Some(_) => " = ",
            None if self.format == "ini" => "=",
            None => " = ",
        }
    }

    fn text(&self) -> String {
        if self.format == "json" {
            return serde_json::to_string_pretty(&self.json).unwrap_or_default() + "\n";
        }
        self.lines.iter().map(|l| format!("{l}\n")).collect()
    }

    pub fn save(&self) -> std::io::Result<()> {
        self.write_beside()?;
        self.put_in_place()
    }
}

/// A game that keeps a 32-bit number often writes it with every digit of the 64-bit one
/// (1.3700000047683716): those false digits go. Anything else stays as written.
fn true_digits(text: &str) -> String {
    let Ok(v) = text.parse::<f64>() else { return text.to_string() };
    let narrow = v as f32;
    if f64::from(narrow) != v {
        return text.to_string();
    }
    let short = narrow.to_string();
    // The same number written another way (2.0 and 2) has no false digits.
    if short.parse() == Ok(v) {
        return text.to_string();
    }
    short
}

/// Two values as the same setting: quotes aside, numbers by value, words in any case.
fn same(a: &str, b: &str) -> bool {
    let un = |x: &str| x.trim().trim_matches(|c| c == '"' || c == '\'').trim().to_string();
    let (a, b) = (un(a), un(b));
    match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => (x - y).abs() < 1e-6,
        _ => a.eq_ignore_ascii_case(&b),
    }
}

/// Two values that name a file as the same one: a game can write the path back with other slashes.
fn same_file_value(a: &str, b: &str) -> bool {
    let plain = |x: &str| x.replace("\\\\", "/").replace('\\', "/");
    same(&plain(a), &plain(b))
}

/// A path as a value in the file's own syntax.
pub fn path_value(format: &str, p: &Path) -> String {
    match format {
        "json" => Value::String(p.to_string_lossy().to_string()).to_string(),
        "ini" => p.to_string_lossy().to_string(),
        // TOML basic strings treat \ as an escape: forward slashes, as the games' own launchers write.
        _ => format!("\"{}\"", p.to_string_lossy().replace('\\', "/").replace('"', "")),
    }
}

/// What the folder a copy goes in (`into`) is still missing of what it must hold (empty: all there).
pub fn missing_in(g: &GameCopy, install: &Path) -> Vec<String> {
    let into = g.into.trim().trim_matches(['/', '\\']);
    if into.is_empty() || into.contains("..") || g.contains.is_empty() {
        return vec![];
    }
    let dir = if into == "." { install.to_path_buf() } else { install.join(into) };
    // An empty folder doesn't count: a release can come with the folders the player's files go in.
    // Nor does a link to a dump the player moved or deleted.
    let there = |e: &std::fs::DirEntry| !empty_dir(&e.path()) && !dead_link(&e.path());
    let names: Vec<String> = std::fs::read_dir(&dir).into_iter().flatten().flatten().filter(there).map(|e| e.file_name().to_string_lossy().to_lowercase()).collect();
    g.contains
        .iter()
        .filter(|c| !c.contains(['*', '/', '\\']))
        .filter(|c| !names.contains(&c.to_lowercase()))
        .cloned()
        .collect()
}

/// The copy's files already where the game reads them (put there by the player, or placed before):
/// the folder they're in. Then no copy has to be picked.
pub fn in_place(g: &GameCopy, install: &Path) -> Option<PathBuf> {
    let into = g.into.trim().trim_matches(['/', '\\']);
    if into.is_empty() || into.contains("..") || !g.contains.iter().any(|c| !c.contains(['*', '/', '\\'])) {
        return None;
    }
    if !missing_in(g, install).is_empty() {
        return None;
    }
    Some(if into == "." { install.to_path_buf() } else { install.join(into) })
}

impl Profile {
    /// The same profile for a game that keeps its files under `user` in the prefix (saves::prefix_user).
    pub fn kept_in(mut self, user: Option<PathBuf>) -> Profile {
        if let Some(pr) = self.prepare.as_mut() {
            pr.prefix_user = user.clone();
        }
        self.prefix_user = user;
        self
    }

    /// `game` (and its `update`) as named inputs, first in the list: `game` and `update`, with every
    /// rule they had. Named inputs are the one way to ask for files; a manifest written with `game`
    /// reads the same as one written with inputs. `{game}` keeps filling in with the main input.
    /// After this `game` is None; `main_copy` gives its rules back, read from the input.
    /// Beta only: removed before 1.0, when no manifest writes `game` any more (the store's boot
    /// profiles are made as inputs by then).
    pub fn lift_game(&mut self) {
        let Some(g) = self.game.take() else { return };
        let mut lifted = vec![crate::inputs::Input::from_copy(&g)];
        if let Some(up) = g.update.as_ref() {
            lifted.push(crate::inputs::Input::from_extra(up));
        }
        // An input of the same id the manifest declares itself is the developer's: theirs stays.
        lifted.retain(|l| !self.inputs.iter().any(|i| i.id == l.id));
        self.inputs.splice(0..0, lifted);
    }

    /// The rules of the player's copy: the main input's, as `GameCopy` (a profile not lifted yet,
    /// in a test, has them in `game`).
    pub fn main_copy(&self) -> Option<GameCopy> {
        self.game.clone().or_else(|| self.main_input().filter(|i| i.role != "runtime").map(crate::inputs::Input::as_copy))
    }

    /// The input the game's big copy box is for: the first one the player picks with role game,
    /// else the first one they pick.
    pub fn main_input(&self) -> Option<&crate::inputs::Input> {
        let picked = || self.inputs.iter().filter(|i| i.picked() && i.role != "update" && i.role != "key");
        picked().find(|i| i.role == "game").or_else(|| picked().next())
    }

    /// Easy Setup, the one rule (the website's rs_sdk_easy is the same, and both are tested against
    /// docs/easy-setup-cases.json): it starts a program, and it takes the player's copy, as the older
    /// `game` block or as a required input of role game or disc that isn't a shared key.
    pub fn easy_setup(&self) -> bool {
        let copy_input = self.inputs.iter().any(|i| !i.optional && i.shared.is_empty() && (i.role == "game" || i.role == "disc"));
        self.start.is_some() && (self.game.is_some() || copy_input)
    }

    /// A settings file, with the changes that aren't saved yet.
    pub fn config_file(&self, id: &str, install: &Path) -> Option<File> {
        self.file_now(self.config.iter().find(|c| c.id == id)?, install)
    }

    fn file_now(&self, c: &Config, install: &Path) -> Option<File> {
        c.unsaved.clone().or_else(|| self.open_config(c, install))
    }

    /// A settings file as it is, also when the game wrote it under another name (near_config).
    fn open_config(&self, c: &Config, install: &Path) -> Option<File> {
        let path = place(&c.file, install, self.prefix_user.as_deref())?;
        let others: Vec<PathBuf> = self.config.iter().filter_map(|o| place(&o.file, install, self.prefix_user.as_deref())).filter(|o| *o != path).collect();
        let path = if path.exists() { path } else { near_config(&path, &others).unwrap_or(path) };
        Some(File::open(path, &c.format))
    }

    pub fn program_for(&self, install: &Path, windows_build: bool) -> Option<PathBuf> {
        let s = self.start.as_ref()?;
        let twin = || if cfg!(windows) { None } else { s.program.iter().find_map(|p| twin_beside(install, p)) };
        let program = (if windows_build { None } else { twin() })
            .or_else(|| listed_program(install, &s.program, windows_build).map(|(_, p)| p))
            .or_else(twin)?;
        // A .NET app host on Linux needs the start script a release ships with it (see
        // `through_start_script`), whether the profile named the Windows program or the host itself.
        Some(if cfg!(windows) { program } else { through_start_script(program) })
    }

    /// The selected program is a Windows one that plays through Proton here. Leftover Windows
    /// files must not turn a native build's config, environment or input paths into Windows paths.
    pub fn through_proton(&self, install: &Path) -> bool {
        self.program_for(install, self.windows_build.unwrap_or(true)).is_some_and(|e| plays_through_proton(&e))
    }

    /// The file the game is given for the player's copy, by its `game` (`GameCopy::file_for`).
    pub fn handed(&self, game: Option<&Path>) -> Option<PathBuf> {
        let copy = game?;
        Some(self.main_copy().map(|g| g.file_for(copy)).unwrap_or_else(|| copy.to_path_buf()))
    }

    pub fn prepare(&self, install: &Path, game: Option<&Path>) -> std::io::Result<()> {
        let handed = self.handed(game);
        let game = handed.as_deref();
        let through_proton = self.through_proton(install);
        let _w = WineFill::new(through_proton);
        for c in &self.config {
            if let Some(f) = self.prepared(c, install, game, through_proton) {
                f.save()?;
            }
        }
        Ok(())
    }

    /// A settings file with what the game needs in it, or None with nothing to put in it. `game`: the
    /// file the game is given.
    fn prepared(&self, c: &Config, install: &Path, game: Option<&Path>, through_proton: bool) -> Option<File> {
        // A path put into a TOML or JSON string: forward slashes, so the backslashes aren't escapes.
        let value_with = |v: &str, files: &BTreeMap<String, PathBuf>| {
            let f = self.filled_with(v, install, game, through_proton, files)?;
            let is_path = ["{install}", "{data}", "{game}", "{input:", "{documents}", "{appdata}", "{local}", "{config}", "{home}"].iter().any(|k| v.contains(k));
            Some(if c.format != "ini" && is_path { f.replace('\\', "/") } else { f })
        };
        let value = |v: &str| value_with(v, &self.input_paths);
        let mut f = self.file_now(c, install)?;
        let mut set = false;
        // A value for one of the player's games is left out when none of them is played.
        let set_now = |v: &str| self.player_games.is_none() || !v.contains(crate::player_games::GAME_ID);
        for (k, v) in c.ensure.iter().filter(|(_, v)| set_now(v)) {
            if let (true, Some(v)) = (f.get(k).is_none_or(|x| x.is_empty()), value(v)) {
                f.set(k, &v);
                set = true;
            }
        }
        for (k, v) in c.always.iter().filter(|(_, v)| set_now(v)) {
            // Its file was picked once and isn't any more: the path of then goes too. Another value
            // is one the player chose in the game itself, and stays.
            let Some(v) = value(v) else {
                let written = value_with(v, &self.input_written);
                if f.get(k).zip(written).is_some_and(|(now, written)| same_file_value(&now, &written)) {
                    f.remove(k);
                    set = true;
                }
                continue;
            };
            f.set(k, &v);
            set = true;
        }
        // Only an INI file may have a key twice.
        let new = c.new.iter().filter(|(_, lines)| !f.existed && (c.format == "ini" || lines.0.len() == 1));
        for (k, lines) in new.collect::<Vec<_>>() {
            for (i, v) in lines.0.iter().filter(|v| set_now(v)).filter_map(|v| value(v)).enumerate() {
                if i == 0 { f.set(k, &v) } else { f.add(k, &v) }
                set = true;
            }
        }
        if let (false, Some(g)) = (c.game_path.is_empty(), game) {
            f.set(&c.game_path, &path_value(&c.format, g));
            set = true;
        }
        // With nothing to put in it the file is left as it is. An empty new one would stop a game
        // that writes its own defaults only when it's missing (PrimeRecomp's primerecomp.ini), and
        // one the game wrote in a form that isn't read here would lose everything in it.
        set.then_some(f)
    }

    /// Fills in the id of the player's game about to be played in the settings files' values.
    pub fn set_game_id(&mut self, id: &str) {
        for c in &mut self.config {
            for v in c.ensure.values_mut().chain(c.always.values_mut()).chain(c.new.values_mut().flat_map(|l| &mut l.0)) {
                *v = v.replace(crate::player_games::GAME_ID, id);
            }
        }
    }

    /// The program and its arguments, with the settings that go on the command line.
    /// `start.env`, filled in; names that aren't allowed are left out.
    /// Puts the player's copy where the recomp reads it (`game.into`), before a start. A folder's
    /// files and folders go in as links (junctions on Windows), a disc image as a hard link, or a
    /// copy when it's on another drive. What's already there stays. Answers what it put there.
    pub fn place(&self, install: &Path, game: Option<&Path>) -> std::io::Result<Vec<PathBuf>> {
        all_or_none(|placed| self.place_each(install, game, placed))
    }

    fn place_each(&self, install: &Path, game: Option<&Path>, placed: &mut Vec<PathBuf>) -> std::io::Result<()> {
        let (Some(g), Some(copy)) = (self.main_copy(), game) else { return Ok(()) };
        let into = g.into.trim().trim_matches(['/', '\\']);
        if into.is_empty() || into.contains("..") {
            return Ok(());
        }
        let dir = if into == "." { install.to_path_buf() } else { install.join(into) };
        // The copy picked is that folder already.
        if dir == copy {
            return Ok(());
        }
        std::fs::create_dir_all(&dir)?;
        let mut items: Vec<PathBuf> = if copy.is_dir() { std::fs::read_dir(copy)?.flatten().map(|e| e.path()).collect() } else { vec![copy.to_path_buf()] };
        // A .cue or .gdi is only the table of contents: the tracks it names come along too (and an
        // .m3u's discs with theirs).
        if !copy.is_dir() {
            let tracks = sheet_tracks(copy);
            // The game wants the disc's one .bin under its own name (ctr-u.bin), and the player
            // picked the sheet: the track it names goes there, not the sheet renamed.
            if tracks.len() == 1 && g.name.trim().to_ascii_lowercase().ends_with(".bin") {
                items = tracks;
            } else {
                items.extend(tracks);
            }
        }
        let single = !copy.is_dir();
        let first = items.first().cloned();
        for from in items {
            let Some(name) = from.file_name() else { continue };
            let to = if single && Some(&from) == first.as_ref() && !g.name.trim().is_empty() && !g.name.contains(['/', '\\']) { dir.join(g.name.trim()) } else { dir.join(name) };
            // A ROM put there in the wrong byte order by an older version: done again.
            if single && to.is_file() {
                let head = std::fs::File::open(&to).ok().and_then(|mut f| read_at(&mut f, 0, 4));
                if head.as_deref().and_then(n64_order).map(|o| o != 0).unwrap_or(false) && to.extension().map(|e| e.eq_ignore_ascii_case("z64")).unwrap_or(false) {
                    let _ = std::fs::remove_file(&to);
                }
            }
            // An empty folder the release came with (targets/exefs, say) is a place for it, not
            // something already there.
            if empty_dir(&to) {
                let _ = std::fs::remove_dir(&to);
            }
            // A link to a dump the player moved or deleted points nowhere: placed again. What's
            // really there stays.
            if dead_link(&to) {
                remove_link(&to)?;
            }
            if to.symlink_metadata().is_ok() {
                continue;
            }
            if from.is_dir() {
                link_dir(&from, &to)?;
            } else if !place_z64(&from, &to)? && std::fs::hard_link(&from, &to).is_err() {
                copy_checked(&from, &to)?;
            }
            placed.push(to);
        }
        Ok(())
    }

    /// After `place`: what the game's folder is still missing of what it must hold (empty: all there).
    pub fn missing_after_place(&self, install: &Path) -> Vec<String> {
        self.main_copy().map(|g| missing_in(&g, install)).unwrap_or_default()
    }

    /// The game's files already where it reads them (put there by the player): the folder they're
    /// in. Then no copy has to be picked.
    /// Its setup step's finished files (`prepare.done`): None when it lists none, else whether
    /// every one is there.
    pub fn build_done(&self, install: &Path) -> Option<bool> {
        self.prepare.as_ref()?.done_in(install)
    }

    /// Whether starting the game hands it the player's copy ({game} in its arguments or
    /// variables). When it doesn't, a finished build is all it needs.
    pub fn start_uses_game(&self) -> bool {
        let main = self.main_input().map(|i| format!("{{input:{}}}", i.id));
        let names = |a: &String| a.contains("{game}") || main.as_ref().is_some_and(|m| a.contains(m.as_str()));
        self.start.as_ref().is_some_and(|s| s.args.iter().chain(s.env.values()).any(names))
    }

    /// The folder this game's setup builds it into (its `folders.game`), filled in, when the
    /// game is built from the player's copy and that folder isn't the game's own: a build the player
    /// has somewhere else can stand in for it. Of a list, the entry that applies, as for every
    /// other list (and as Play reads it): the first whose `if` exists, else the one without `if`.
    pub fn build_home(&self, install: &Path) -> Option<PathBuf> {
        self.prepare.as_ref()?;
        self.start.as_ref()?;
        build_folder(applying(self.folders.get("game")?, install, self.prefix_user.as_deref())?, install, self.prefix_user.as_deref())
    }

    /// Whether build_home can ever give a folder. An entry whose `if` isn't there now still counts:
    /// the setup step may only make it when it has to (a copy it unpacks). One listed after an
    /// entry without `if` never applies.
    pub fn can_have_build_home(&self, install: &Path) -> bool {
        if self.prepare.is_none() || self.start.is_none() {
            return false;
        }
        let list = self.folders.get("game").map(Vec::as_slice).unwrap_or_default();
        let last = list.iter().position(|p| p.when.is_empty()).map_or(list.len(), |i| i + 1);
        list[..last].iter().any(|p| build_folder(p, install, self.prefix_user.as_deref()).is_some())
    }

    /// What a step that keeps the copy (`prepare.keeps_copy`) kept from it: its build folder, when
    /// it's there with files in it. A build folder that's gone took what it kept with it.
    pub fn kept_from_copy(&self, install: &Path) -> Option<PathBuf> {
        if !self.prepare.as_ref()?.keeps_copy {
            return None;
        }
        let home = self.build_home(install)?;
        let has_files = std::fs::read_dir(&home).ok()?.flatten().next().is_some();
        has_files.then_some(home)
    }

    pub fn already_in_place(&self, install: &Path) -> Option<PathBuf> {
        in_place(&self.main_copy()?, install)
    }

    pub fn env_vars(&self, install: &Path, game: Option<&Path>) -> Vec<(String, String)> {
        let handed = self.handed(game);
        let game = handed.as_deref();
        let through_proton = self.through_proton(install);
        let _w = WineFill::new(through_proton);
        self.start.as_ref().map(|s| s.env.iter().filter(|(k, _)| env_name_ok(k)).filter_map(|(k, v)| {
            Some((k.clone(), self.filled(v, install, game, through_proton)?))
        }).collect()).unwrap_or_default()
    }

    /// A value with everything filled in, also the files the player picked (`{input:disc}`). None
    /// while one of those isn't there.
    fn filled(&self, v: &str, install: &Path, game: Option<&Path>, through_proton: bool) -> Option<String> {
        self.filled_with(v, install, game, through_proton, &self.input_paths)
    }

    fn filled_with(&self, v: &str, install: &Path, game: Option<&Path>, through_proton: bool, files: &BTreeMap<String, PathBuf>) -> Option<String> {
        let value = crate::inputs::expand(&fill(v, install, game, self.prefix_user.as_deref()), files, through_proton);
        (!value.contains("{input:")).then_some(value)
    }

    pub fn command(&self, install: &Path, game: Option<&Path>, picks: &BTreeMap<String, usize>) -> Option<(PathBuf, Vec<String>)> {
        self.command_for(install, game, picks, self.windows_build.unwrap_or(true))
    }

    /// The command it runs. `windows_build`: the installed build is the Windows one (on Windows, or
    /// through Proton), so the profile's Windows program comes first. With a native build, a program
    /// with the same name comes first: an old `.exe` left beside it (a switch from the Windows build)
    /// must not hide the native one.
    /// A game its setup step builds (`prepare`) and then starts from the folder it built
    /// ("--play {home}/Games/Game", or "--play {install}/Game"): that folder, when it isn't there.
    /// Built somewhere the player then moved or deleted, or a manifest that now builds somewhere
    /// else (Hookshot moving from {home}/Games into its install folder), it can't start, and
    /// building it again puts it back.
    pub fn built_folder_missing(&self, install: &Path) -> Option<PathBuf> {
        self.prepare.as_ref()?;
        let s = self.start.as_ref()?;
        // Inside the game's own folder only the folder its setup builds into counts: other
        // {install} paths in `start` are the release's own files, not something it built.
        let home_inside = self.build_home(install).filter(|h| h.starts_with(install));
        let outside = ["{home}/", "{documents}/", "{local}/", "{config}/", "{appdata}/"];
        s.args.iter().find_map(|a| {
            let p = path_in(a, install, self.prefix_user.as_deref());
            let built_outside = outside.iter().any(|r| a.starts_with(r));
            let built_inside = a.starts_with("{install}/") && home_inside.as_ref().is_some_and(|h| p.starts_with(h));
            let ours = built_outside || built_inside;
            (ours && !p.exists()).then_some(p)
        })
    }

    /// Whether `exe` is what Play starts in `install`: also a native build by the name its start gives
    /// the Windows one (Game.x86_64 for "Game.exe"), when that's the build that plays here.
    pub fn plays(&self, install: &Path, exe: &Path) -> bool {
        self.program_for(install, self.windows_build.unwrap_or(true)).is_some_and(|p| p == exe)
    }

    /// Whether `exe` is the program its start names (in any of its forms: the Windows one, or the
    /// native build by that name on Linux and Mac).
    pub fn starts_program(&self, exe: &Path) -> bool {
        let Some(s) = self.start.as_ref() else { return false };
        let low = |p: &Path, ext: bool| (if ext { p.extension() } else { p.file_name() }).map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        let name = low(exe, false);
        s.program.iter().any(|p| {
            let want = Path::new(p);
            let want_name = low(want, false);
            // Game.AppImage for Game-nightly-4-x86_64.AppImage, as Play finds it.
            let base = want_name.split('.').next().unwrap_or_default();
            let twin = matches!(low(want, true).as_str(), "appimage" | "");
            // The program inside Game.app, for "Game.app", as named_program finds it.
            let in_bundle = want_name.ends_with(".app") && exe.ancestors().any(|a| low(a, false) == want_name);
            want_name == name || in_bundle || (twin && !base.is_empty() && name.starts_with(base) && low(want, true) == low(exe, true))
        })
    }

    /// Start With's programs, relative to `install`: the one Play starts, and the one the player
    /// picked in the game's settings. A recomp that ships its own tools (a setup worker, a
    /// compiler, each kept build's game) offered them all to start by hand (#464). It's the program
    /// Play resolves, not every file sharing its name: a kept build or a builder named like the
    /// game isn't the game. None when the start names no program that's there: Start With then
    /// offers every program in the folder, as before.
    pub fn start_with(&self, install: &Path, picked: Option<&Path>) -> Option<Vec<String>> {
        let started = self.program_for(install, self.windows_build.unwrap_or(true))?;
        let rel = |p: &Path| p.strip_prefix(install).ok().map(|r| r.to_string_lossy().to_string());
        let mut out = vec![rel(&started)?];
        // Held Play only starts a program inside the game's folder, so one picked elsewhere can't be offered.
        let own = picked.filter(|p| p.is_file() && *p != started.as_path()).and_then(rel);
        out.extend(own);
        Some(out)
    }

    pub fn command_for(&self, install: &Path, game: Option<&Path>, picks: &BTreeMap<String, usize>, windows_build: bool) -> Option<(PathBuf, Vec<String>)> {
        let exe = self.program_for(install, windows_build)?;
        let through_proton = plays_through_proton(&exe);
        crate::boot::runnable(&exe);
        Some((exe, self.expanded_args(install, game, picks, through_proton)))
    }

    /// The command line it gives its program: its own arguments (the player's copy among them) and
    /// the settings that go there.
    pub fn args_for(&self, install: &Path, game: Option<&Path>, picks: &BTreeMap<String, usize>) -> Vec<String> {
        self.expanded_args(install, game, picks, self.through_proton(install))
    }

    fn expanded_args(&self, install: &Path, game: Option<&Path>, picks: &BTreeMap<String, usize>, through_proton: bool) -> Vec<String> {
        let handed = self.handed(game);
        let game = handed.as_deref();
        let _w = WineFill::new(through_proton);
        let Some(s) = self.start.as_ref() else { return vec![] };
        let mut args: Vec<String> = s.args.iter().map(|a| fill(a, install, game, self.prefix_user.as_deref())).collect();
        for st in self.settings.iter().filter(|s| s.target == "args") {
            if let Some(c) = picks.get(&st.id).and_then(|i| st.choices.get(*i)) {
                args.extend(c.args.iter().map(|a| fill(a, install, game, self.prefix_user.as_deref())));
            }
            args.extend(self.slider_args(st).into_iter().map(|a| fill(&a, install, game, self.prefix_user.as_deref())));
        }
        crate::inputs::arguments(&args, &self.input_paths, through_proton)
    }

    /// A command-line slider the player moved: its arguments with the number in place of {value}.
    /// Not moved: nothing, so the game keeps its own value.
    fn slider_args(&self, st: &Setting) -> Vec<String> {
        let (Some(sl), Some(v)) = (st.slider.as_ref(), self.slider_vals.get(&st.id)) else { return vec![] };
        let list = if st.args.is_empty() { &sl.args } else { &st.args };
        list.iter().map(|a| a.replace("{value}", v)).collect()
    }

    /// Whether a setting is hidden behind Show Advanced Options: itself, or its whole group.
    pub fn is_advanced(&self, st: &Setting) -> bool {
        st.advanced || (!st.group.is_empty() && self.groups.iter().any(|g| g.advanced && g.id == st.group))
    }

    /// A slider's value now: in its file (or the player's, on the command line), else the game's
    /// default, else its low end. Only how it reads changes (`Slider::shown`), never the file.
    pub fn slider_now(&self, st: &Setting, install: &Path) -> Option<String> {
        let sl = st.slider.as_ref()?;
        let un = |x: &str| x.trim().trim_matches(|c| c == '"' || c == '\'').trim().to_string();
        let key = if sl.key.is_empty() { st.id.as_str() } else { sl.key.as_str() };
        let now = if st.target == "args" { self.slider_vals.get(&st.id).cloned() } else { self.config_file(&st.target, install).and_then(|f| f.get(key)) };
        let written = now.or_else(|| st.defaults.get(key).cloned()).map(|v| un(&v)).filter(|v| !v.is_empty());
        Some(written.map(|v| sl.shown(&v)).unwrap_or_else(|| sl.text(sl.min)))
    }

    /// A bindings setting's actions now: each one's keys as its file has them (or the game's
    /// defaults), in order.
    pub fn bindings_now(&self, st: &Setting, install: &Path) -> Vec<Vec<String>> {
        let Some(b) = st.bindings.as_ref() else { return vec![] };
        let f = self.config_file(&st.target, install);
        b.actions.iter().map(|a| f.as_ref().and_then(|f| f.get(&a.key)).or_else(|| st.defaults.get(&a.key).cloned()).map(|v| b.split(&v)).unwrap_or_default()).collect()
    }

    /// Whether any action of a bindings setting is on other keys than the game's defaults.
    pub fn bindings_changed(&self, st: &Setting, install: &Path) -> bool {
        let Some(b) = st.bindings.as_ref() else { return false };
        b.actions.iter().zip(self.bindings_now(st, install)).any(|(a, now)| st.defaults.get(&a.key).map(|d| b.split(d) != now).unwrap_or(false))
    }

    /// A value the game wrote itself (in its own menu) that isn't one of a setting's choices: as
    /// written (less a number's false digits), to show. Only for a setting whose choices all set
    /// the same one key.
    pub fn own_value(&self, st: &Setting, install: &Path) -> Option<String> {
        if st.target == "args" || st.slider.is_some() || st.bindings.is_some() || st.choices.is_empty() {
            return None;
        }
        let keys: std::collections::BTreeSet<&String> = st.choices.iter().flat_map(|c| c.set.keys()).collect();
        if keys.len() != 1 || st.choices.iter().any(|c| c.set.len() != 1) {
            return None;
        }
        let k = keys.into_iter().next()?;
        let v = self.config_file(&st.target, install)?.get(k)?;
        if st.choices.iter().any(|c| c.set.get(k).map(|x| same(x, &v)).unwrap_or(false)) {
            return None;
        }
        let v = v.trim().trim_matches(|c| c == '"' || c == '\'').trim().to_string();
        (!v.is_empty()).then(|| true_digits(&v))
    }

    /// Which choice each setting is on (the first whose values all match), and whether it applies.
    pub fn current(&self, install: &Path, picks: &BTreeMap<String, usize>) -> Vec<(usize, bool)> {
        let mut files: BTreeMap<String, File> = BTreeMap::new();
        for c in &self.config {
            if let Some(f) = self.config_file(&c.id, install) {
                files.insert(c.id.clone(), f);
            }
        }
        self.settings
            .iter()
            .map(|st| {
                if st.target == "args" {
                    return (picks.get(&st.id).copied().filter(|i| *i < st.choices.len()).unwrap_or(0), true);
                }
                let Some(f) = files.get(&st.target) else { return (0, true) };
                let val = |k: &str| st.value_in(f, k).unwrap_or_default();
                // When no choice matches, the one with the game's defaults.
                let i = st
                    .choice_in(f)
                    .or_else(|| st.choices.iter().position(|c| c.set.iter().all(|(k, v)| st.defaults.get(k).map(|d| same(d, v)).unwrap_or(false))))
                    .unwrap_or(0);
                let applies = st.when.iter().all(|(k, v)| same(&val(k), v) || (f.get(k).is_none() && self.default_of(k).map(|d| same(&d, v)).unwrap_or(false)));
                (i, applies)
            })
            .collect()
    }

    /// The arguments the settings on the command line add (for a profile that doesn't say how the
    /// game starts: the launcher starts `program` as usual, with these).
    pub fn setting_args(&self, install: &Path, program: &Path, picks: &BTreeMap<String, usize>) -> Vec<String> {
        let _w = WineFill::new(plays_through_proton(program));
        let mut args = vec![];
        for st in self.settings.iter().filter(|s| s.target == "args") {
            if let Some(c) = picks.get(&st.id).and_then(|i| st.choices.get(*i)) {
                args.extend(c.args.iter().map(|a| fill(a, install, None, self.prefix_user.as_deref())));
            }
            args.extend(self.slider_args(st).into_iter().map(|a| fill(&a, install, None, self.prefix_user.as_deref())));
        }
        args
    }

    /// The values its settings have in their files, to put back after an update replaces the files.
    pub fn kept(&self, install: &Path) -> Vec<(String, String, String)> {
        let mut out = vec![];
        for c in &self.config {
            let Some(f) = self.config_file(&c.id, install).filter(|f| f.existed) else { continue };
            let mut keys: Vec<&String> = self
                .settings
                .iter()
                .filter(|s| s.target == c.id)
                .flat_map(|s| s.choices.iter().flat_map(|ch| ch.set.keys()).chain(s.slider.as_ref().map(|sl| if sl.key.is_empty() { &s.id } else { &sl.key })).chain(s.bindings.iter().flat_map(|b| b.actions.iter().map(|a| &a.key))))
                .collect();
            keys.sort();
            keys.dedup();
            for k in keys {
                if let Some(v) = f.get(k) {
                    out.push((c.id.clone(), k.clone(), v));
                }
            }
        }
        out
    }

    /// Puts back what `kept` read, where an update changed it.
    pub fn restore(&self, install: &Path, kept: &[(String, String, String)]) {
        for c in &self.config {
            let mine: Vec<_> = kept.iter().filter(|(id, _, _)| *id == c.id).collect();
            if mine.is_empty() {
                continue;
            }
            let Some(mut f) = self.config_file(&c.id, install).filter(|f| f.existed) else { continue };
            let mut changed = false;
            for (_, k, v) in mine {
                // Only keys the new file still has.
                if f.get(k).map(|now| now != *v).unwrap_or(false) {
                    f.set(k, v);
                    changed = true;
                }
            }
            if changed {
                let _ = f.save();
            }
        }
    }

    fn default_of(&self, key: &str) -> Option<String> {
        self.settings.iter().find_map(|s| s.defaults.get(key).cloned())
    }

    /// Put a setting on one of its choices (a settings file's settings; "args" ones are kept by the caller).
    pub fn pick(&self, install: &Path, id: &str, choice: usize) -> Result<(), String> {
        let mut p = self.clone();
        p.change_choice(install, id, choice)?;
        p.write_changes()
    }

    pub fn folder(&self, name: &str, install: &Path) -> Option<PathBuf> {
        place(self.folders.get(name)?, install, self.prefix_user.as_deref())
    }
}

// ---------- Match My Screen ----------

impl Profile {
    /// A last choice, Match My Screen, on each setting that writes a resolution (width and height
    /// keys, or one "WxH" value) or a screen shape (a number like 1.777, or "16:9"), when all its
    /// choices are plain values in one format: the main monitor's size or shape, written the way
    /// the other choices are. Settings with named choices ("Stretch") are left as they are.
    pub fn add_screen_choices(&mut self, screen: Option<(u32, u32)>) {
        let Some((w, h)) = screen.filter(|(w, h)| *w >= 320 && *h >= 200) else { return };
        for st in self.settings.iter_mut() {
            if st.target == "args" || st.slider.is_some() || st.bindings.is_some() || st.choices.len() < 2 || st.screen.is_some() {
                continue;
            }
            if let Some((set, shown)) = screen_values(st, w, h) {
                st.choices.push(Choice { label: format!("Match my screen \u{b7} {shown}"), set, args: vec![] });
                st.screen = Some(shown);
            }
        }
    }

    /// Before Play, after the monitor changed: the settings the player put on Match My Screen get
    /// its size or shape now, where the file doesn't have it already. Gives back the ones it wrote.
    pub fn follow_screen(&self, install: &Path, ids: &[String]) -> Vec<String> {
        let mut out = vec![];
        for st in self.settings.iter().filter(|s| s.screen.is_some() && ids.contains(&s.id)) {
            let last = st.choices.len() - 1;
            let Some(f) = self.config_file(&st.target, install).filter(|f| f.existed) else { continue };
            let on = st.choices[last].set.iter().all(|(k, v)| f.get(k).map(|x| same(&x, v)).unwrap_or(false));
            if !on && self.pick(install, &st.id, last).is_ok() {
                out.push(st.id.clone());
            }
        }
        out
    }
}

/// The common name of a screen's shape ("21:9" for 3440x1440), or its own when none is close.
pub fn shape_name(w: u32, h: u32) -> String {
    const SHAPES: [(u32, u32); 9] = [(4, 3), (5, 4), (3, 2), (16, 10), (5, 3), (16, 9), (21, 9), (32, 10), (32, 9)];
    let r = w as f64 / h as f64;
    let (best, err) = SHAPES.iter().map(|&(a, b)| ((a, b), ((a as f64 / b as f64) - r).abs() / r)).fold(((0, 0), f64::MAX), |m, x| if x.1 < m.1 { x } else { m });
    if err <= 0.035 {
        return format!("{}:{}", best.0, best.1);
    }
    let g = gcd(w, h);
    format!("{}:{}", w / g, h / g)
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 { a.max(1) } else { gcd(b, a % b) }
}

/// What Match My Screen writes on this setting, and what it shows ("3440\u{d7}1440", "21:9"); None
/// when its choices aren't all plain sizes or shapes in one format.
fn screen_values(st: &Setting, w: u32, h: u32) -> Option<(BTreeMap<String, String>, String)> {
    let keys: Vec<&String> = st.choices[0].set.keys().collect();
    if keys.is_empty() || st.choices.iter().any(|c| !c.args.is_empty() || c.set.keys().collect::<Vec<_>>() != keys) {
        return None;
    }
    let plain = |v: &str| -> Option<u32> { let v = v.trim(); (!v.is_empty() && v.len() <= 5 && v.bytes().all(|b| b.is_ascii_digit())).then(|| v.parse().ok()).flatten() };
    let size = format!("{w}\u{d7}{h}");
    let hint = |k: &str, words: &[&str]| { let k = k.to_ascii_lowercase(); words.iter().any(|w| k.contains(w)) };
    if keys.len() == 2 {
        // Width and height in their own keys: whole numbers, the width the bigger one in each.
        let (a, b) = (keys[0], keys[1]);
        let mut pairs = vec![];
        for c in &st.choices {
            pairs.push((plain(&c.set[a])?, plain(&c.set[b])?));
        }
        let fits = |p: &[(u32, u32)]| p.iter().all(|&(x, y)| y >= 200 && x <= 16384 && (x as f64 / y as f64) >= 1.2 && (x as f64 / y as f64) <= 4.0);
        let flipped: Vec<(u32, u32)> = pairs.iter().map(|&(x, y)| (y, x)).collect();
        let named = |k: &str, end: char| hint(k, &["width", "height", "res", "size"]) || k.to_ascii_lowercase().ends_with(end) || k.to_ascii_lowercase().ends_with(if end == 'x' { 'w' } else { 'h' });
        let (wk, hk) = if fits(&pairs) { (a, b) } else if fits(&flipped) { (b, a) } else { return None };
        if !named(wk, 'x') || !named(hk, 'y') {
            return None;
        }
        return Some((BTreeMap::from([(wk.clone(), w.to_string()), (hk.clone(), h.to_string())]), size));
    }
    if keys.len() != 1 {
        return None;
    }
    let k = keys[0];
    // A text value in the file's own syntax keeps its quotes ("\"1280x720\"" in TOML or JSON): read
    // inside them, and written with the same ones.
    let unq = |v: &str| -> (String, String) {
        let v = v.trim();
        for q in ["\"", "'"] {
            if v.len() >= 2 && v.starts_with(q) && v.ends_with(q) {
                return (v[1..v.len() - 1].trim().to_string(), q.to_string());
            }
        }
        (v.to_string(), String::new())
    };
    let parsed: Vec<(String, String)> = st.choices.iter().map(|c| unq(&c.set[k])).collect();
    let q = parsed[0].1.clone();
    if parsed.iter().any(|(_, x)| *x != q) {
        return None;
    }
    let vals: Vec<&str> = parsed.iter().map(|(v, _)| v.as_str()).collect();
    // "1280x720": the same separator in each (x, X, the times sign or *, with or without spaces).
    let split = |v: &str| -> Option<(String, String, String)> {
        let i = v.find(|c: char| !c.is_ascii_digit())?;
        let j = v.rfind(|c: char| !c.is_ascii_digit())?;
        let j = j + v[j..].chars().next()?.len_utf8();
        let (x, sep, y) = (&v[..i], &v[i..j], &v[j..]);
        let mid = sep.trim();
        (plain(x).is_some() && plain(y).is_some() && ["x", "X", "\u{d7}", "*"].contains(&mid)).then(|| (x.to_string(), sep.to_string(), y.to_string()))
    };
    if let Some(first) = split(vals[0]) {
        if vals.iter().all(|v| split(v).map(|p| p.1 == first.1 && plain(&p.0).unwrap_or(0) > plain(&p.2).unwrap_or(u32::MAX)).unwrap_or(false)) {
            return Some((BTreeMap::from([(k.clone(), format!("{q}{w}{}{h}{q}", first.1))]), size));
        }
        return None;
    }
    let shape = shape_name(w, h);
    // "16:9": a shape, written the same way.
    let ratio = |v: &str| -> Option<String> { let (x, y) = v.split_once(':')?; (plain(x).is_some() && plain(y).is_some()).then(|| v[x.len()..v.len() - y.len()].to_string()) };
    if let Some(sep) = ratio(vals[0]) {
        if vals.iter().all(|v| ratio(v).as_deref() == Some(sep.as_str())) {
            let (x, y) = shape.split_once(':')?;
            return Some((BTreeMap::from([(k.clone(), format!("{q}{x}{sep}{y}{q}"))]), shape));
        }
        return None;
    }
    // 1.777: a shape as a number, on a setting that says it's one, with as many decimals as the others.
    if !hint(k, &["aspect", "ratio", "shape"]) && !hint(&st.label, &["aspect", "ratio", "shape"]) && !hint(&st.id, &["aspect", "ratio", "shape"]) {
        return None;
    }
    let num = |v: &str| -> Option<(f64, usize)> {
        let d = v.split_once('.').map(|(_, f)| f.len()).unwrap_or(0);
        (v.bytes().all(|b| b.is_ascii_digit() || b == b'.') && v.matches('.').count() <= 1).then(|| v.parse::<f64>().ok().filter(|x| (1.0..=4.0).contains(x)).map(|x| (x, d))).flatten()
    };
    let mut decimals = 0;
    for v in &vals {
        decimals = decimals.max(num(v)?.1);
    }
    if decimals == 0 {
        return None;
    }
    Some((BTreeMap::from([(k.clone(), format!("{q}{:.*}{q}", decimals, w as f64 / h as f64))]), shape))
}

// ---------- the player's copy ----------

fn read_at(f: &mut std::fs::File, at: u64, n: usize) -> Option<Vec<u8>> {
    f.seek(SeekFrom::Start(at)).ok()?;
    let mut b = vec![0u8; n];
    f.read_exact(&mut b).ok()?;
    Some(b)
}

#[derive(Debug, PartialEq)]
enum Holds {
    Nothing,
    OnlyMedia,
    Files,
}

/// What a folder picked as the player's copy holds, a few levels down: nothing, only pictures,
/// videos and documents, or other files. Windows' own notes about a folder don't count.
fn folder_holds(p: &Path) -> Holds {
    let mut stack = vec![(p.to_path_buf(), 0usize)];
    let (mut seen, mut any) = (0usize, false);
    while let Some((d, depth)) = stack.pop() {
        // A folder it can't read, or one deeper than it looks, might have the game in it.
        let Ok(list) = std::fs::read_dir(&d) else { return Holds::Files };
        for e in list.flatten() {
            seen += 1;
            if seen > 5000 {
                return Holds::Files;
            }
            let path = e.path();
            if path.is_dir() {
                if depth >= 4 {
                    return Holds::Files;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            if matches!(name.as_str(), "desktop.ini" | "thumbs.db" | ".ds_store") {
                continue;
            }
            any = true;
            let ext = path.extension().map(|x| x.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
            if !NOT_A_GAME.contains(&ext.as_str()) {
                return Holds::Files;
            }
        }
    }
    if any { Holds::OnlyMedia } else { Holds::Nothing }
}

/// A file in the top folder of an ISO 9660 disc image (PlayStation 2 and most others), in 2048-byte
/// sectors or raw CD ones (2352 bytes, the data after a 24 or 16-byte header), which is how a
/// PlayStation .bin keeps them.
fn iso9660_has(path: &Path, name: &str) -> bool {
    let Ok(mut f) = std::fs::File::open(path) else { return false };
    for (sector, data_at) in [(2048u64, 0u64), (2352, 24), (2352, 16)] {
        let Some(pvd) = read_at(&mut f, 16 * sector + data_at, 2048) else { continue };
        if &pvd[1..6] == b"CD001" {
            return iso9660_root_has(&mut f, &pvd, sector, data_at, name);
        }
    }
    false
}

/// A file in the root folder the volume descriptor `pvd` points to. The folder is read a sector at
/// a time, since raw sectors keep each 2048 bytes of it apart.
fn iso9660_root_has(f: &mut std::fs::File, pvd: &[u8], sector: u64, data_at: u64, name: &str) -> bool {
    let root = &pvd[156..190];
    let lba = u32::from_le_bytes([root[2], root[3], root[4], root[5]]) as u64;
    let size = (u32::from_le_bytes([root[10], root[11], root[12], root[13]]) as usize).min(1 << 20);
    let mut dir = Vec::with_capacity(size);
    for s in 0..size.div_ceil(2048) as u64 {
        let Some(part) = read_at(f, (lba + s) * sector + data_at, 2048) else { break };
        dir.extend(part);
    }
    if dir.is_empty() {
        return false;
    }
    let want = name.to_ascii_uppercase();
    let mut i = 0;
    while i < dir.len() {
        let len = dir[i] as usize;
        if len == 0 {
            i = (i / 2048 + 1) * 2048;
            continue;
        }
        if i + 33 > dir.len() {
            break;
        }
        let nl = dir[i + 32] as usize;
        if i + 33 + nl <= dir.len() {
            let n = String::from_utf8_lossy(&dir[i + 33..i + 33 + nl]).to_ascii_uppercase();
            if n.split(';').next() == Some(want.as_str()) {
                return true;
            }
        }
        i += len;
    }
    false
}

/// A file in the top folder of an Xbox 360 disc image (XDVDFS).
/// Where an Xbox disc image's file system is, if it has one this reader (and the games) know.
fn xdvdfs_part(path: &Path) -> Option<u64> {
    let mut f = std::fs::File::open(path).ok()?;
    [0u64, 0x2080000, 0xFD90000, 0x18300000].into_iter().find(|part| read_at(&mut f, part + 32 * 2048, 20).map(|d| &d[..] == b"MICROSOFT*XBOX*MEDIA").unwrap_or(false))
}

fn xdvdfs_has(path: &Path, name: &str) -> bool {
    let Ok(mut f) = std::fs::File::open(path) else { return false };
    let want = name.to_ascii_lowercase();
    for part in [0u64, 0x2080000, 0xFD90000, 0x18300000] {
        let Some(d) = read_at(&mut f, part + 32 * 2048, 28) else { continue };
        if &d[..20] != b"MICROSOFT*XBOX*MEDIA" {
            continue;
        }
        let sector = u32::from_le_bytes([d[20], d[21], d[22], d[23]]) as u64;
        let size = (u32::from_le_bytes([d[24], d[25], d[26], d[27]]) as usize).min(1 << 20);
        let Some(t) = read_at(&mut f, part + sector * 2048, size) else { return false };
        let mut pos = 0;
        while pos + 14 <= t.len() {
            if t[pos] == 0xFF && t[pos + 1] == 0xFF {
                pos = (pos / 2048 + 1) * 2048;
                continue;
            }
            let nl = t[pos + 13] as usize;
            if pos + 14 + nl > t.len() {
                break;
            }
            if String::from_utf8_lossy(&t[pos + 14..pos + 14 + nl]).to_ascii_lowercase() == want {
                return true;
            }
            pos = (pos + 14 + nl + 3) & !3;
        }
        return false;
    }
    false
}

/// A link to a folder: a junction on Windows (no administrator rights needed), a symlink elsewhere.
/// A link (a junction on Windows, a symlink elsewhere: the dump folders `place` links in) whose
/// target is gone. A hard-linked or copied file is a real file, never dead.
pub fn dead_link(p: &Path) -> bool {
    let link = p.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) || is_junction(p);
    link && std::fs::metadata(p).is_err()
}

#[cfg(windows)]
fn is_junction(p: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    // FILE_ATTRIBUTE_REPARSE_POINT: a junction link_dir made.
    p.symlink_metadata().is_ok_and(|m| m.file_attributes() & 0x400 != 0)
}

#[cfg(not(windows))]
fn is_junction(_: &Path) -> bool {
    false
}

/// Takes a link away, never what it points to: a symlink as a file, a junction as an empty
/// folder. Never remove_dir_all, which would follow it into the player's dump.
pub(crate) fn remove_link(p: &Path) -> std::io::Result<()> {
    std::fs::remove_file(p).or_else(|_| std::fs::remove_dir(p))
}

pub(crate) fn link_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        crate::win::junction(from, to).map_err(|e| std::io::Error::other(format!("Couldn't link {} into the game's folder: {e}", from.display())))
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(from, to)
    }
}

/// Whether this is the player's copy the game wants. Err says why not.
/// A copy packed in an archive (.7z, .zip, .rar) for a game that doesn't read archives itself:
/// its kind.
pub fn packed(g: &GameCopy, p: &Path) -> Option<String> {
    packed_by_name(g, p).filter(|_| p.is_file())
}

/// `packed` told by the path's name alone, for a path already known to be a file: asking the disk
/// again for each game, on a network drive, waits on the network every time.
pub fn packed_by_name(g: &GameCopy, p: &Path) -> Option<String> {
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    (["7z", "zip", "rar"].contains(&ext.as_str()) && !g.name.to_lowercase().ends_with(&format!(".{ext}")) && !g.label.to_lowercase().contains(&format!(".{ext}"))).then_some(ext)
}

impl GameCopy {
    /// The file the game is given for the player's copy. A .cue, .gdi or .m3u stands for a disc
    /// kept as several files: a game whose label (or `name`) names that kind of file reads it, and
    /// any other one reads single disc images, so it's given the disc's first data track (the
    /// .bin). An .m3u for a game that names .cue or .gdi gets its first disc's sheet.
    pub fn file_for(&self, copy: &Path) -> PathBuf {
        let ext = copy.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if !matches!(ext.as_str(), "cue" | "gdi" | "m3u") || self.names_kind(&ext) {
            return copy.to_path_buf();
        }
        if ext == "m3u" {
            let first = crate::roms::first_disc(copy);
            let named = first.as_deref().and_then(Path::extension).is_some_and(|e| self.names_kind(&e.to_string_lossy().to_ascii_lowercase()));
            if let (Some(disc), true) = (first, named) {
                return disc;
            }
        }
        let tracks = crate::roms::sheet_data_tracks(copy).unwrap_or_default();
        tracks.into_iter().next().unwrap_or_else(|| copy.to_path_buf())
    }

    /// The label or the file name asks for this kind of file: ".cue", or "cue" as a word.
    fn names_kind(&self, ext: &str) -> bool {
        let label = self.label.to_ascii_lowercase();
        let as_word = label.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == ext);
        as_word || self.name.to_ascii_lowercase().ends_with(&format!(".{ext}"))
    }

    /// Whether its check tells this game's copy from another game's of the same console: a file
    /// only this game has, a disc ID. "Any disc image" or "any N64 ROM" doesn't, so
    /// it isn't used to find the game among the player's copies.
    pub fn identifies(&self) -> bool {
        self.identifies_by_contents() || self.check.ids.iter().any(|i| crate::roms::id_key(i).len() >= 3)
    }

    /// Told apart by what's in it (a file only this game has, its N64 cartridge code), not an ID.
    pub fn identifies_by_contents(&self) -> bool {
        self.identifies_kind(true) || self.identifies_kind(false)
    }

    /// Only checks that `check_copy` applies to this kind of input can identify it. A file
    /// inside an extracted folder says nothing about an arbitrary package or ROM file.
    pub fn identifies_kind(&self, folder: bool) -> bool {
        self.identifies_as(folder, true)
    }

    /// The same for one copy. A build ID is read only from a folder or a .nup, so it says nothing
    /// about a Switch NSP, XCI, NSZ or XCZ.
    pub fn identifies_copy(&self, p: &Path, folder: bool) -> bool {
        self.identifies_as(folder, folder || !crate::roms::is_switch_dump(p) || nup::is_package(p))
    }

    /// Whether this copy is proven to be the game: something only the game has was read in it.
    /// `check_copy` alone says nothing speaks against it, and lets one whose ID can't be read through.
    /// A folder's `check.file` counts too when no IDs are listed, also a name every game of the
    /// console has: then it's all there is to go by.
    pub fn proves(&self, p: &Path) -> bool {
        if check_copy(self, p).is_err() {
            return false;
        }
        let folder = p.is_dir();
        let c = &self.check;
        // An ID that isn't one of the game's was refused above.
        let id_read = !c.ids.is_empty() && crate::roms::copy_id(p).is_some();
        let file_there = folder && c.ids.is_empty() && !c.file.is_empty();
        id_read || file_there || self.identifies_copy(p, folder)
    }

    fn identifies_as(&self, folder: bool, build: bool) -> bool {
        let c = &self.check;
        let own = |f: &str| !f.is_empty() && !COMMON_FILES.iter().any(|x| f.eq_ignore_ascii_case(x));
        (build && !c.nup_build_id.is_empty()) || if folder {
            !c.mac_bundle_ids.is_empty() || own(&c.file)
        } else {
            !c.n64_id.is_empty() || own(&c.xdvdfs) || own(&c.iso9660)
        }
    }
}

/// Files every game of a console has, so they can't tell one game from another.
const COMMON_FILES: [&str; 9] = ["default.xex", "default.xbe", "eboot.bin", "param.sfo", "system.cnf", "main.npdm", "main", "main.dol", "boot.bin"];

/// The copy's own ID when the game lists IDs and it isn't one of them. None when none are listed
/// or the copy's ID can't be read.
pub(crate) fn wrong_copy_id(g: &GameCopy, p: &Path) -> Option<String> {
    let ids: Vec<String> = g.check.ids.iter().map(|i| crate::roms::id_key(i)).filter(|i| i.len() >= 3).collect();
    if ids.is_empty() {
        return None;
    }
    let id = crate::roms::copy_id(p)?;
    let listed = ids.iter().any(|w| id.starts_with(w.as_str()));
    (!listed).then_some(id)
}

pub fn check_copy(g: &GameCopy, p: &Path) -> Result<(), String> {
    let folder = p.is_dir();
    // A game packed in an archive: unpacked first (set_game_copy does that for .7z, .zip and .rar).
    if let Some(ext) = packed(g, p) {
        return Err(format!("That's a compressed file (.{ext}). Unpack it first with 7-Zip or Windows, then pick the game file inside it."));
    }
    let kind_ok = match g.kind.as_str() {
        "folder" => folder,
        "iso_or_folder" => folder || p.is_file(),
        _ => p.is_file(),
    };
    if !kind_ok {
        let disc = g.label.to_lowercase().contains("iso") || g.label.to_lowercase().contains("disc");
        return Err(if !folder { "It needs the game's folder, not a file.".into() } else if disc { "It needs the disc image (.iso), not a folder.".into() } else { "It needs the file itself, not a folder.".into() });
    }
    if !g.check.mac_bundle_ids.is_empty() {
        let id = crate::macos::bundle_identifier(p)
            .ok_or("Pick your copy of the Mac game (.app).")?;
        if !g.check.mac_bundle_ids.contains(&id) {
            return Err("That Mac app is a different game.".into());
        }
    }
    if folder {
        if !g.check.file.is_empty() && !p.join(&g.check.file).is_file() && !std::fs::read_dir(p).into_iter().flatten().flatten().any(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(&g.check.file)) {
            return Err(format!("That folder doesn't have {}.", g.check.file));
        }
        if !g.check.nup_build_id.is_empty() {
            return check_nup_build(&g.check.nup_build_id, nup::build_id_of_folder(p));
        }
        // An extracted game whose ID can be read (a PlayStation game's param.sfo, an Xbox 360 game's
        // default.xex) and isn't one of this game's. One whose ID can't be read isn't refused.
        if let Some(id) = wrong_copy_id(g, p) {
            return Err(format!("That folder is a different game (its ID is {id})."));
        }
        // With nothing more to check by: a folder with nothing in it, or only pictures and videos
        // (the launcher's own screenshots folder, say), is never anyone's game.
        if g.check.file.is_empty() {
            match folder_holds(p) {
                Holds::Nothing => return Err("That folder is empty. Pick the folder with your copy of the game.".into()),
                Holds::OnlyMedia => return Err("That folder only has pictures, videos or documents in it. Pick the folder with your copy of the game.".into()),
                Holds::Files => {}
            }
        }
        return Ok(());
    }
    // An Xbox 360 title update or DLC has the game's title ID but isn't the game. The folder scan
    // leaves them out (roms::is_extra_package); a pick by hand is refused here.
    if !g.takes_extras {
        match crate::roms::extra_package_kind(p) {
            Some("update") => return Err("That's a title update for the game, not the game itself.".into()),
            Some(_) => return Err("That's DLC for the game, not the game itself.".into()),
            None => {}
        }
    }
    // A compressed disc image (.rvz, .chd...) for a recomp that reads plain ones: said now, rather
    // than the game failing to read it. One whose label names that kind takes it. An NKit image
    // keeps .iso at the end (Game.nkit.iso), so its name is looked at too.
    let ext = image_kind(p);
    // A picture, a document or a video picked by mistake: never anyone's game.
    if NOT_A_GAME.contains(&ext.as_str()) && !g.label.to_lowercase().contains(&format!(".{ext}")) && !g.name.to_lowercase().ends_with(&format!(".{ext}")) {
        return Err("That's a picture, document or video, not your copy of the game. Pick the game file itself.".into());
    }
    // A program (the recomp's own .exe, a .dll beside it): never the player's copy, unless the copy
    // it asks for is a program of that kind.
    if PROGRAMS.contains(&ext.as_str()) && !g.label.to_lowercase().contains(&format!(".{ext}")) && !g.name.to_lowercase().ends_with(&format!(".{ext}")) {
        return Err("That's a program, not your copy of the game. Pick the game file itself.".into());
    }
    if wants_plain(g, p) {
        return Err(reads_plain_said(&ext));
    }
    // A .cue, .gdi or .m3u: what's on the disc is in its data tracks, so those are what's checked.
    // A sheet whose tracks aren't beside it is said now, rather than read as the wrong game.
    let on_disc = crate::roms::data_files(p);
    if on_disc.is_empty() {
        return Err(crate::roms::no_tracks_said(p));
    }
    if !g.check.iso9660.is_empty() && !on_disc.iter().any(|d| iso9660_has(d, &g.check.iso9660)) {
        return Err("That disc image isn't the release this recomp reads.".into());
    }
    // A disc ID that isn't one of this game's (a copy whose ID can't be read isn't refused).
    if let Some(id) = wrong_copy_id(g, p) {
        return Err(format!("That's a different game's disc image (its ID is {id})."));
    }
    if !g.check.xdvdfs.is_empty() && !xdvdfs_has(p, &g.check.xdvdfs) {
        return Err(if xdvdfs_part(p).is_none() {
            "That disc image can't be read: it may be incomplete, compressed or not an Xbox disc. Use a full, uncompressed .iso of your disc.".into()
        } else {
            "That disc image isn't the game this recomp reads.".into()
        });
    }
    if !g.check.nup_build_id.is_empty() {
        // By the package's magic, not its name; only its headers and `main`'s first bytes are read.
        if nup::is_package(p) {
            return check_nup_build(&g.check.nup_build_id, nup::build_id_of_package(p));
        }
        // A Switch NSP, XCI, NSZ or XCZ keeps its build encrypted, so it can't be read without keys:
        // like a copy whose ID can't be read, it isn't refused for it. Its ids check it instead
        // (roms::copy_id reads an NSP's or NSZ's ticket, else the title ID in any of their names).
        if !crate::roms::is_switch_dump(p) {
            return Err("That isn't a Nintendo Switch .nup package.".into());
        }
    }
    let wants_n64 = !g.check.n64_region.is_empty() || !g.check.n64_id.is_empty() || g.check.n64_rev.is_some() || [".z64", ".n64", ".v64"].iter().any(|e| g.name.to_lowercase().ends_with(e));
    if wants_n64 {
        // An N64 ROM starts with one of three byte patterns; anything else isn't one.
        let Some(h) = n64_header(p) else {
            return Err("That isn't an N64 ROM. Pick your game's .z64, .n64 or .v64 file.".into());
        };
        {
            if !g.check.n64_id.is_empty() && !h[0x3C..0x3E].eq_ignore_ascii_case(g.check.n64_id.as_bytes()) {
                return Err("That ROM is a different game.".into());
            }
            let c = h[0x3E] as char;
            if !g.check.n64_region.is_empty() && c.is_ascii_uppercase() && !g.check.n64_region.contains(c) {
                return Err(if g.check.n64_region == "E" {
                    "That ROM isn't the USA version, which this recomp needs.".into()
                } else {
                    "That ROM is from a region this recomp doesn't read.".into()
                });
            }
            if let Some(rev) = g.check.n64_rev {
                if h[0x3F] != rev {
                    return Err("That ROM is a different version (revision) of the game than this recomp reads.".into());
                }
            }
        }
    }
    Ok(())
}

/// The build a package or folder is, against the one the recomp needs.
fn check_nup_build(want: &str, have: Result<String, String>) -> Result<(), String> {
    let have = have?;
    if nup::matches(&have, want)? {
        Ok(())
    } else {
        Err(format!("That copy is build {}. This recomp needs build {}.", &have[..8], want.trim().to_ascii_lowercase()))
    }
}

/// Kinds of file that are never a game: pictures, documents, videos, shortcuts.
const PROGRAMS: [&str; 9] = ["exe", "dll", "so", "appimage", "msi", "bat", "cmd", "sh", "pyd"];
const NOT_A_GAME: [&str; 24] = ["jpg", "jpeg", "png", "gif", "bmp", "webp", "heic", "avif", "tif", "tiff", "ico", "txt", "pdf", "doc", "docx", "rtf", "html", "htm", "url", "lnk", "mp4", "mkv", "avi", "mov"];

/// Why a compressed image is turned away.
fn reads_plain_said(ext: &str) -> String {
    format!("That's a compressed .{ext} image, and this recomp reads plain .iso files.")
}

/// The same, with the offer to make a plain copy of it (convert.rs). Only take_pick makes it, for
/// the game's main file: that file's screen has the button.
pub(crate) fn convert_offer(p: &Path) -> String {
    format!("CONVERT|{}", reads_plain_said(&image_kind(p)))
}

/// A compressed image for a copy that has to be a plain one: its label doesn't name that kind.
pub(crate) fn wants_plain(g: &GameCopy, p: &Path) -> bool {
    if g.kind == "folder" || p.is_dir() {
        return false;
    }
    let (ext, label) = (image_kind(p), g.label.to_lowercase());
    always_made_plain(&ext) && !label.contains(&format!(".{ext}")) && !label.contains(&format!("{ext} "))
}

/// A compressed image a recomp only reads when its label names the type. A .ciso or .tgc isn't one:
/// many recomps list those in `formats` alone, which isn't known here (take_pick offers the plain
/// copy to the others).
fn always_made_plain(kind: &str) -> bool {
    !matches!(kind, "ciso" | "tgc") && compressed(kind)
}

/// The compressed kinds of disc image: their bytes aren't the disc's.
fn compressed(kind: &str) -> bool {
    kind == "nkit" || crate::file_types::converter(kind).is_some()
}

/// A file's kind by the end of its name, "nkit" for an NKit image under any name.
fn image_kind(p: &Path) -> String {
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let name = p.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if name.ends_with(".nkit.iso") || name.ends_with(".nkit.gcz") || (ext == "iso" && nkit_image(p)) {
        return "nkit".into();
    }
    ext
}

/// Whether a file is a compressed disc image, so its bytes can't be held against a plain one's.
pub(crate) fn squeezed(p: &Path) -> bool {
    compressed(&image_kind(p))
}

/// An NKit image under a plain .iso name: NKit writes "NKIT" at 0x200 of the GameCube and Wii
/// images it makes.
fn nkit_image(p: &Path) -> bool {
    let Ok(mut f) = std::fs::File::open(p) else { return false };
    read_at(&mut f, 0x200, 4).map(|b| b == b"NKIT").unwrap_or(false)
}

/// A SNES ROM whose size isn't one a full dump has (a multiple of 32 KB, plus 512 bytes when it
/// keeps a copier's header): most likely an incomplete or damaged file. Said, never refused.
pub fn odd_snes_size(p: &Path) -> bool {
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if ext != "sfc" && ext != "smc" {
        return false;
    }
    let Ok(m) = std::fs::metadata(p) else { return false };
    let n = m.len();
    n >= 32 * 1024 && n % 0x8000 != 0 && n % 0x8000 != 512
}

/// The byte order an N64 ROM is in: 0 for .z64 (as the console reads it), 2 for .v64 (every two
/// bytes swapped), 4 for .n64 (every four bytes reversed). None: not an N64 ROM.
pub(crate) fn n64_order(first: &[u8]) -> Option<u8> {
    match first.get(..4)? {
        [0x80, 0x37, 0x12, 0x40] => Some(0),
        [0x37, 0x80, 0x40, 0x12] => Some(2),
        [0x40, 0x12, 0x37, 0x80] => Some(4),
        _ => None,
    }
}

/// Bytes from any N64 ROM in .z64 order.
pub fn n64_to_z64(b: &mut [u8], order: u8) {
    match order {
        2 => b.chunks_exact_mut(2).for_each(|c| c.swap(0, 1)),
        4 => b.chunks_exact_mut(4).for_each(|c| c.reverse()),
        _ => {}
    }
}

/// The files a .cue, .gdi or .m3u names that sit right beside it, read by the scanner's own sheet
/// reader (crate::roms). They're put in the game's folder under their own names, so a file in
/// another folder, or one reached through "..", is never brought along.
pub fn sheet_tracks(sheet: &Path) -> Vec<PathBuf> {
    let Some(dir) = sheet.parent() else { return vec![] };
    let files = crate::roms::sheet_files(sheet).unwrap_or_default();
    files.into_iter().filter(|f| f.parent() == Some(dir)).collect()
}

/// An N64 ROM's first 64 bytes (its header), in .z64 order whatever order the file is in.
fn n64_header(path: &Path) -> Option<Vec<u8>> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut h = read_at(&mut f, 0, 64)?;
    let order = n64_order(&h)?;
    n64_to_z64(&mut h, order);
    Some(h)
}

/// An N64 ROM's country letter (byte 0x3E), in any of the three byte orders ROMs come in.
#[allow(dead_code)]
fn n64_country(path: &Path) -> Option<char> {
    let c = n64_header(path)?[0x3E] as char;
    c.is_ascii_uppercase().then_some(c)
}

/// A .v64 or .n64 ROM placed under a .z64 name: written out in .z64 order (a link would hand the
/// game bytes in the wrong order: "bad N64 magic"). True when it did that.
fn place_z64(from: &Path, to: &Path) -> std::io::Result<bool> {
    let wants_z64 = to.extension().map(|e| e.eq_ignore_ascii_case("z64")).unwrap_or(false);
    if !wants_z64 {
        return Ok(false);
    }
    let mut f = std::fs::File::open(from)?;
    let Some(head) = read_at(&mut f, 0, 4) else { return Ok(false) };
    let Some(order) = n64_order(&head).filter(|o| *o != 0) else { return Ok(false) };
    let mut b = std::fs::read(from)?;
    n64_to_z64(&mut b, order);
    std::fs::write(to, b)?;
    Ok(true)
}

#[cfg(test)]
mod tests {

    #[test]
    fn json_bytes_without_a_byte_order_mark_parse() {
        let v = super::parse_json_bytes(b"{\"format\":1}");
        assert_eq!(v, Some(serde_json::json!({ "format": 1 })));
    }

    #[test]
    fn json_bytes_with_a_byte_order_mark_parse() {
        let v = super::parse_json_bytes(b"\xef\xbb\xbf{\"format\":1}");
        assert_eq!(v, Some(serde_json::json!({ "format": 1 })));
    }

    #[test]
    fn a_manifest_saved_with_a_byte_order_mark_is_still_read() {
        let dir = std::env::temp_dir().join(format!("rl-profile-bom-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("recomplauncher.json"), "\u{feff}{\"format\":1}").unwrap();
        let found = super::release_profile(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found.map(|p| p.profile.format), Some(1));
    }

    // Mario Tennis Fever's mistake (v0.1.2): config.file as one path instead of a list.
    const ONE_PATH: &str = "{\n  \"format\": 1,\n  \"start\": { \"program\": [\"game.exe\"] },\n  \"config\": [\n    { \"id\": \"main\", \"format\": \"ini\", \"file\": \"{install}/game.ini\" }\n  ]\n}";

    #[test]
    fn a_file_problem_names_the_field_and_what_it_should_be() {
        assert_eq!(super::file_problem(ONE_PATH.as_bytes()), "\"config[0].file\" should be a list.");
    }

    #[test]
    fn a_file_problem_names_a_missing_field() {
        let text = r#"{"format":1,"settings":[{"id":"a","label":"A","choices":[]},{"label":"B"}]}"#;
        assert_eq!(super::file_problem(text.as_bytes()), "\"settings[1]\" needs \"id\".");
    }

    #[test]
    fn a_file_problem_gives_the_line_of_broken_json() {
        assert_eq!(super::file_problem(b"{\n  \"format\": 1,\n}"), "It isn't valid JSON (line 3, column 1).");
    }

    #[test]
    fn a_file_problem_asks_for_format_1() {
        assert_eq!(super::file_problem(br#"{"format":2}"#), "\"format\" has to be 1.");
    }

    #[test]
    fn a_folder_without_a_file_has_no_file_problem() {
        let dir = std::env::temp_dir().join(format!("rl-no-file-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let problem = super::installed_file_problem(&crate::library::Installed { path: dir.clone(), ..Default::default() });
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(problem, None);
    }

    #[test]
    fn a_start_and_a_game_without_opens_write_none() {
        let file = r#"{"format":1,"start":{"program":["game.exe"]},"games":[{"id":"a","name":"A"},{"id":"b","name":"B"}]}"#;
        let plain: super::Profile = serde_json::from_str(file).unwrap();
        let games = crate::games::of(plain.games.as_ref(), &serde_json::Value::Null);
        assert!(!serde_json::to_string(&plain).unwrap().contains("opens"));
        assert!(!serde_json::to_string(&games).unwrap().contains("opens"));
    }

    #[test]
    fn system_reads_each_part_and_a_profile_without_it_writes_none() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"system":{"linux":{"glibc":"2.35","graphics":{"vulkan":"1.3"}},"windows":{"version":"11"}}}"#).unwrap();
        let s = p.system.as_ref().unwrap();
        assert_eq!(s.for_build("linux").unwrap().glibc, "2.35");
        assert_eq!(s.for_build("linux").unwrap().graphics["vulkan"], "1.3");
        assert_eq!(s.for_build("windows").unwrap().version, "11");
        assert!(s.for_build("macos").is_none());
        // Setups fingerprinted from the profile before `system` existed stay set up.
        let plain: super::Profile = serde_json::from_str(r#"{"format":1}"#).unwrap();
        assert!(!serde_json::to_string(&plain).unwrap().contains("system"));
    }

    #[test]
    fn easy_setup_follows_the_websites_rule() {
        let p = |v: serde_json::Value| serde_json::from_value::<super::Profile>(v).unwrap().easy_setup();
        assert!(p(serde_json::json!({ "start": { "program": ["Game.exe"] }, "game": {} })));
        assert!(!p(serde_json::json!({ "game": {} })));
        assert!(!p(serde_json::json!({ "start": { "program": ["Game.exe"] } })));
        assert!(p(serde_json::json!({ "start": { "program": ["Game.exe"] }, "inputs": [{ "id": "d", "label": "Disc", "role": "disc", "formats": [{ "type": "file" }] }] })));
        assert!(p(serde_json::json!({ "start": { "program": ["Game.exe"] }, "inputs": [{ "id": "g", "label": "Game", "role": "game", "formats": [{ "type": "file" }] }] })));
        // Without a program to start, the launcher can't set it up from the copy.
        assert!(!p(serde_json::json!({ "inputs": [{ "id": "g", "label": "Game", "role": "game", "formats": [{ "type": "file" }] }] })));
        assert!(!p(serde_json::json!({ "inputs": [{ "id": "g", "label": "Game", "role": "game", "optional": true, "formats": [{ "type": "file" }] }] })));
        assert!(!p(serde_json::json!({ "inputs": [{ "id": "k", "label": "K", "role": "key", "shared": "switch.prod-keys" }] })));
    }

    /// The cases the website's rs_sdk_easy runs too, so the two can't drift apart.
    #[test]
    fn easy_setup_matches_the_shared_cases() {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../docs/easy-setup-cases.json")).unwrap();
        let cases = all["cases"].as_array().unwrap();
        assert!(cases.len() >= 10);
        for c in cases {
            let p: super::Profile = serde_json::from_value(c["profile"].clone()).unwrap();
            assert_eq!(p.easy_setup(), c["easy"].as_bool().unwrap(), "{}", c["name"]);
            // Read the way find reads it (the older game block as an input), it's the same answer.
            let mut lifted = p.clone();
            lifted.lift_game();
            assert_eq!(lifted.easy_setup(), c["easy"].as_bool().unwrap(), "{} (lifted)", c["name"]);
        }
    }

    #[test]
    fn setup_step_options_show_where_they_apply_and_add_their_args_when_ticked() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"args":["--prepare"],"options":[
            {"id":"dlss","label":"Upscaler A","args":["--fetch-a","--accept-a"],"gpu":"nvidia","license":{"name":"A","url":"https://example.com/a"}},
            {"id":"fsr4","label":"Upscaler B","args":["--b"],"gpu":"amd","os":["windows"],"license":{"name":"B","url":"https://example.com/b"}},
            {"id":"hd","label":"HD textures","args":["--hd"],"unknown":"ignored"},
            {"id":"extra","label":"Extra","args":["--x"],"default":false,"os":["linux"]},
            {"id":"broken","label":"Broken","args":"--not-a-list"}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        let ids = |os: &str, rtx: bool, amd: bool| pr.options_here(os, rtx, amd).iter().map(|o| o.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids("windows", true, false), ["dlss", "hd"]);
        assert_eq!(ids("windows", false, true), ["fsr4", "hd"]);
        assert_eq!(ids("linux", true, false), ["dlss", "hd", "extra"]);
        // A Steam Deck: an AMD chip on Linux.
        assert_eq!(ids("linux", false, true), ["hd", "extra"]);
        assert_eq!(ids("macos", false, false), ["hd"]);
        // A license starts off; the others start on. The player's ticks win.
        let mut picked = std::collections::BTreeMap::new();
        assert_eq!(pr.option_args("windows", true, false, &picked), ["--hd"]);
        picked.insert("dlss".to_string(), true);
        picked.insert("hd".to_string(), false);
        assert_eq!(pr.option_args("windows", true, false, &picked), ["--fetch-a", "--accept-a"]);
        // "default": false starts off.
        assert_eq!(pr.option_args("linux", false, false, &std::collections::BTreeMap::new()), ["--hd"]);
        // Not on this PC: never added, whatever was ticked.
        assert!(pr.option_args("windows", false, true, &picked).is_empty());
    }

    #[test]
    fn a_required_option_with_a_license_starts_unticked_and_holds_setup_until_ticked() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"options":[
            {"id":"vs","label":"Build tools","args":["--accept-vs-license"],"required":true,"default":true,"license":{"name":"VS","url":"https://example.com/vs"}}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        let mut picked = std::collections::BTreeMap::new();
        // "default": true doesn't accept a license for the player.
        let ids = |picked: &std::collections::BTreeMap<String, bool>| pr.unticked_required("windows", false, false, picked).iter().map(|o| o.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&picked), ["vs"]);
        assert!(pr.option_args("windows", false, false, &picked).is_empty());
        picked.insert("vs".to_string(), true);
        assert!(ids(&picked).is_empty());
        assert_eq!(pr.option_args("windows", false, false, &picked), ["--accept-vs-license"]);
    }

    #[test]
    fn a_required_option_without_a_license_can_start_ticked() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"options":[
            {"id":"tools","label":"Tools","args":["--tools"],"required":true}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        let mut picked = std::collections::BTreeMap::new();
        assert!(pr.unticked_required("linux", false, false, &picked).is_empty());
        picked.insert("tools".to_string(), false);
        assert_eq!(pr.unticked_required("linux", false, false, &picked).len(), 1);
    }

    #[test]
    fn a_required_option_this_pc_isnt_offered_doesnt_hold_setup() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"options":[
            {"id":"vs","label":"Build tools","args":["--vs"],"required":true,"os":["windows"],"license":{"name":"VS","url":"https://example.com/vs"}},
            {"id":"dlss","label":"Upscaler A","args":["--a"],"required":true,"gpu":"nvidia","default":false}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        // A Steam Deck: neither applies.
        assert!(pr.unticked_required("linux", false, true, &std::collections::BTreeMap::new()).is_empty());
    }

    #[test]
    fn an_option_added_after_setup_is_unanswered_until_the_player_answers_it() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"options":[
            {"id":"hd","label":"HD textures","args":["--hd"]},
            {"id":"dlss","label":"Upscaler A","args":["--a"],"gpu":"nvidia","license":{"name":"A","url":"https://example.com/a"}}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        // Set up when only "hd" existed: "dlss" came with an update.
        let mut picked = std::collections::BTreeMap::from([("hd".to_string(), true)]);
        let ids = |picked: &std::collections::BTreeMap<String, bool>| pr.unanswered("windows", true, false, picked).iter().map(|o| o.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&picked), ["dlss"]);
        // Not now is an answer too.
        picked.insert("dlss".to_string(), false);
        assert!(ids(&picked).is_empty());
    }

    #[test]
    fn an_option_this_pc_isnt_offered_is_never_unanswered() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["Builder.exe"],"options":[
            {"id":"dlss","label":"Upscaler A","args":["--a"],"gpu":"nvidia"}]}}"#).unwrap();
        let pr = p.prepare.unwrap();
        // A Steam Deck: no RTX card, so DLSS is never asked about.
        assert!(pr.unanswered("linux", false, true, &std::collections::BTreeMap::new()).is_empty());
    }

    #[test]
    fn a_program_the_player_picked_is_told_apart_from_the_one_it_starts() {
        let p: super::Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Hopper.AppImage","HopperBuilder.exe"],"args":["--play","{home}/Games/Hopper"]},
            "prepare":{"program":["HopperBuilder.exe"],"args":["--prepare","--game","{game}"]}}"#).unwrap();
        use std::path::Path;
        assert!(p.starts_program(Path::new("C:/Games/Hopper/HopperBuilder.exe")));
        assert!(p.starts_program(Path::new("/opt/Hopper-nightly-80-x86_64.AppImage")));
        // The game the builder made, or anything else: the player's own pick.
        assert!(!p.starts_program(Path::new("C:/Games/Hopper/bin/hopper.exe")));
        assert!(!p.starts_program(Path::new("/opt/HopperEditor.exe")));
    }

    // A release folder like Cubic.Heroes' in #464: the game, the launcher's setup worker, a
    // compiler and a kept build of the game under the same name.
    fn cubic_folder(n: &str) -> PathBuf {
        let d = tmp(n);
        for rel in ["CubicHeroes.exe", "setup/worker.exe", "setup/zig/zig.exe", "builds/1.0.2/CubicHeroes.exe"] {
            let file = d.join(rel);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, b"MZ").unwrap();
        }
        d
    }

    fn cubic_profile() -> Profile {
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["CubicHeroes.exe"]}}"#).unwrap();
        p.windows_build = Some(true);
        p
    }

    #[test]
    fn start_with_offers_only_the_program_play_starts() {
        let d = cubic_folder("sw-only");
        let got = cubic_profile().start_with(&d, None);
        assert_eq!(got, Some(vec!["CubicHeroes.exe".to_string()]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn start_with_keeps_the_program_the_player_picked() {
        let d = cubic_folder("sw-picked");
        let picked = d.join("builds").join("1.0.2").join("CubicHeroes.exe");
        let got = cubic_profile().start_with(&d, Some(&picked)).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(Path::new(&got[1]), Path::new("builds/1.0.2/CubicHeroes.exe"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn start_with_leaves_out_a_pick_outside_the_games_folder() {
        let d = cubic_folder("sw-elsewhere");
        let elsewhere = tmp("sw-elsewhere-pick").join("Other.exe");
        std::fs::write(&elsewhere, b"MZ").unwrap();
        let got = cubic_profile().start_with(&d, Some(&elsewhere));
        assert_eq!(got, Some(vec!["CubicHeroes.exe".to_string()]));
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(elsewhere.parent().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn start_with_offers_a_program_built_into_a_subfolder_not_the_builder() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("sw-subfolder");
        // Longshot's release (#494): the builder at the top, the game it built in Longshot/.
        std::fs::create_dir_all(d.join("Longshot")).unwrap();
        for n in ["longshot-builder", "Longshot/longshot"] {
            let p = d.join(n);
            std::fs::write(&p, b"\x7fELF").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Longshot/longshot"]}}"#).unwrap();
        p.windows_build = Some(false);
        assert_eq!(p.start_with(&d, None), Some(vec!["Longshot/longshot".to_string()]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn start_with_offers_every_program_without_a_start_program() {
        let d = cubic_folder("sw-nostart");
        let p: Profile = serde_json::from_str(r#"{"format":1}"#).unwrap();
        assert_eq!(p.start_with(&d, None), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn start_with_offers_every_program_when_the_named_one_isnt_there() {
        let d = cubic_folder("sw-renamed");
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Renamed.exe"]}}"#).unwrap();
        p.windows_build = Some(true);
        assert_eq!(p.start_with(&d, None), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_built_game_that_was_moved_away_is_noticed() {
        let home = dirs::home_dir().unwrap();
        let name = format!("rl-built-{}", std::process::id());
        let p: super::Profile = serde_json::from_str(&format!(r#"{{"format":1,"start":{{"program":["HopperBuilder.exe"],"args":["--play","{{home}}/{name}"]}},
            "prepare":{{"program":["HopperBuilder.exe"],"args":["--prepare"]}}}}"#)).unwrap();
        let install = std::env::temp_dir();
        assert_eq!(p.built_folder_missing(&install), Some(home.join(&name)));
        std::fs::create_dir_all(home.join(&name)).unwrap();
        assert_eq!(p.built_folder_missing(&install), None);
        let _ = std::fs::remove_dir_all(home.join(&name));
        // Without a build step, a folder named on the command line is the game's business.
        let plain: super::Profile = serde_json::from_str(&format!(r#"{{"format":1,"start":{{"program":["Hopper.exe"],"args":["--data","{{home}}/{name}"]}}}}"#)).unwrap();
        assert_eq!(plain.built_folder_missing(&install), None);
    }

    /// A builder profile that builds into `{install}/Game` and starts with `start_args`.
    fn builds_into_install(start_args: &str) -> super::Profile {
        let json = format!(r#"{{"format":1,"start":{{"program":["HopperBuilder.exe"],"args":[{start_args}]}},
            "prepare":{{"program":["HopperBuilder.exe"],"args":["--prepare","--out","{{install}}/Game"]}},
            "folders":{{"game":[{{"path":"{{install}}/Game"}}]}}}}"#);
        serde_json::from_str(&json).unwrap()
    }

    #[test]
    fn a_build_folder_inside_the_install_folder_that_is_missing_is_noticed() {
        let install = std::env::temp_dir().join(format!("rl-built-inside-{}", std::process::id()));
        std::fs::create_dir_all(&install).unwrap();
        let p = builds_into_install(r#""--play","{install}/Game""#);
        let game = std::path::PathBuf::from(super::fill("{install}/Game", &install, None, None));
        assert_eq!(p.built_folder_missing(&install), Some(game));
        std::fs::create_dir_all(install.join("Game")).unwrap();
        assert_eq!(p.built_folder_missing(&install), None);
        let _ = std::fs::remove_dir_all(&install);
    }

    #[test]
    fn an_install_path_that_isnt_the_build_folder_is_not_taken_for_a_build() {
        // A release file named in `start` (its own config) isn't something the setup built.
        let install = std::env::temp_dir().join(format!("rl-not-built-{}", std::process::id()));
        std::fs::create_dir_all(&install).unwrap();
        let p = builds_into_install(r#""--config","{install}/settings.ini""#);
        assert_eq!(p.built_folder_missing(&install), None);
        let _ = std::fs::remove_dir_all(&install);
    }

    #[test]
    fn the_build_folder_of_a_list_is_the_entry_whose_if_exists() {
        let install = std::env::temp_dir().join(format!("rl-build-home-if-{}", std::process::id()));
        std::fs::create_dir_all(&install).unwrap();
        let mut p = builds_into_install(r#""--play","{install}/Game""#);
        let listed = serde_json::json!([{ "path": "{install}/Other", "if": "{install}/use-other" }, { "path": "{install}/Game" }]);
        p.folders.insert("game".into(), serde_json::from_value(listed).unwrap());
        let filled = |s: &str| std::path::PathBuf::from(super::fill(s, &install, None, None));
        assert_eq!(p.build_home(&install), Some(filled("{install}/Game")));
        std::fs::write(install.join("use-other"), b"").unwrap();
        assert_eq!(p.build_home(&install), Some(filled("{install}/Other")));
        let _ = std::fs::remove_dir_all(&install);
    }

    #[test]
    fn place_and_build_home_take_the_same_entry_of_a_list() {
        let install = std::env::temp_dir().join(format!("rl-build-home-place-{}", std::process::id()));
        std::fs::create_dir_all(&install).unwrap();
        let mut p = builds_into_install(r#""--play","{install}/Game""#);
        let listed = serde_json::json!([{ "path": "{install}/Other", "if": "{install}/use-other" }, { "path": "{install}/Game" }]);
        p.folders.insert("game".into(), serde_json::from_value(listed).unwrap());
        let agree = |p: &Profile| assert_eq!(p.build_home(&install), super::place(&p.folders["game"], &install, None));
        agree(&p);
        std::fs::write(install.join("use-other"), b"").unwrap();
        agree(&p);
        let _ = std::fs::remove_dir_all(&install);
    }

    #[test]
    fn appimage_embedded_profile_wins_and_binds_renamed_container() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        let path = dir.0.join("Renamed game \u{03b1}.AppImage");
        let raw = br#"{"format":1,"name":"Embedded game","game":{"label":"embedded"},
            "start":{"program":["Original.AppImage"],"args":["--disc","{game}"],"env":{"MP_DISC":"{game}"}},
            "prepare":{"program":["Original.AppImage"],"args":["--prepare"]}}"#;
        std::fs::write(&path, image(Some(raw), backhand::compression::Compressor::Gzip)).unwrap();
        std::fs::write(dir.0.join("recomplauncher.json"), r#"{"format":1,"game":{"label":"adjacent"}}"#).unwrap();
        let entry = serde_json::json!({"tag":"v1","launcher_from":"release","launcher":{"format":1,"game":{"label":"catalog"}}});
        let owned = release_profile(&dir.0).unwrap();
        assert!(owned.embedded);
        assert_eq!(owned.raw["name"], "Embedded game");
        assert!(owned.location.ends_with(".AppImage!/recomplauncher.json"));
        let profile = find_own(&dir.0, "", &entry).unwrap();
        assert_eq!(profile.game.unwrap().label, "embedded");
        let start = profile.start.unwrap();
        assert_eq!(start.program, ["Renamed game \u{03b1}.AppImage"]);
        assert_eq!(start.args, ["--disc", "{game}"]);
        assert_eq!(start.env["MP_DISC"], "{game}");
        assert_eq!(profile.prepare.unwrap().program, ["Renamed game \u{03b1}.AppImage"]);
    }

    #[test]
    fn appimage_invalid_or_missing_metadata_falls_back_to_adjacent_then_catalog() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        let entry = serde_json::json!({"tag":"v1","launcher_from":"release","launcher":{"format":1,"game":{"label":"catalog"}}});
        for content in [None, Some(&b"not JSON"[..]), Some(&br#"{"format":2}"#[..]),
                        Some(&br#"{"format":1,"start":{"program":42}}"#[..])] {
            std::fs::write(dir.0.join("game.AppImage"), image(content, backhand::compression::Compressor::Xz)).unwrap();
            let adjacent = dir.0.join("recomplauncher.json");
            std::fs::write(&adjacent, r#"{"format":1,"game":{"label":"adjacent"}}"#).unwrap();
            assert_eq!(find_own(&dir.0, "", &entry).unwrap().game.unwrap().label, "adjacent");
            assert!(!release_profile(&dir.0).unwrap().embedded);
            std::fs::remove_file(&adjacent).unwrap();
            assert_eq!(find_own(&dir.0, "", &entry).unwrap().game.unwrap().label, "catalog");
        }
    }

    #[test]
    fn appimage_replacement_is_read_without_a_stale_extracted_copy() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        let path = dir.0.join("game.AppImage");
        for label in ["first", "other"] {
            let raw = serde_json::json!({"format":1,"game":{"label":label}}).to_string();
            std::fs::write(&path, image(Some(raw.as_bytes()), backhand::compression::Compressor::Zstd)).unwrap();
            assert_eq!(find_own(&dir.0, "", &Value::Null).unwrap().game.unwrap().label, label);
        }
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn appimage_multiple_containers_do_not_override_the_folder_profile() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        for name in ["first.AppImage", "second.AppImage"] {
            std::fs::write(dir.0.join(name), image(Some(br#"{"format":1,"game":{"label":"embedded"}}"#),
                                                   backhand::compression::Compressor::Gzip)).unwrap();
        }
        std::fs::write(dir.0.join("recomplauncher.json"), r#"{"format":1,"game":{"label":"adjacent"}}"#).unwrap();
        assert_eq!(find_own(&dir.0, "", &Value::Null).unwrap().game.unwrap().label, "adjacent");
    }

    #[test]
    fn appimage_plain_folders_keep_existing_fallback_order() {
        use crate::appimage::tests::TempDir;
        let dir = TempDir::new();
        let entry = serde_json::json!({"tag":"v1","launcher_from":"release","launcher":{"format":1,"game":{"label":"catalog"}}});
        assert_eq!(find_own(&dir.0, "", &entry).unwrap().game.unwrap().label, "catalog");
        std::fs::write(dir.0.join("recomplauncher.json"), r#"{"format":1,"game":{"label":"adjacent"}}"#).unwrap();
        assert_eq!(find_own(&dir.0, "", &entry).unwrap().game.unwrap().label, "adjacent");
        assert!(release_profile(Path::new("")).is_none());
    }


    #[cfg(unix)]
    #[test]
    fn a_native_build_starts_its_own_region() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join("rl-test-twin");
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for n in ["pd.pal.x86_64", "pd.jpn.x86_64", "pd.x86_64", "libSDL2.so", "pd.ini"] {
            let p = d.join(n);
            std::fs::write(&p, b"x").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(super::native_twin(&d, "pd.i686.exe").unwrap().file_name().unwrap(), "pd.x86_64");
        assert_eq!(super::native_twin(&d, "pd.pal.i686.exe").unwrap().file_name().unwrap(), "pd.pal.x86_64");
        assert!(super::native_twin(&d, "other.exe").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn dusklight_starts_its_mac_program_instead_of_appledouble_metadata() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("dusklight-appledouble");
        let exe = d.join("Dusklight.app/Contents/MacOS/Dusklight");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, b"#!/bin/sh\nexit 0\n").unwrap();
        let metadata = d.join("._Dusklight.app");
        std::fs::write(&metadata, b"\x00\x05\x16\x07AppleDouble").unwrap();
        // Windows-formatted drives can give the metadata the same run permission as the program.
        std::fs::set_permissions(&metadata, std::fs::Permissions::from_mode(0o755)).unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["dusklight.exe","Dusklight.app/Contents/MacOS/Dusklight"]}}"#).unwrap();
        let got = p.command_for(&d, None, &BTreeMap::new(), false).unwrap().0;
        assert_eq!(got, exe);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_native_twin_never_uses_appledouble_metadata_with_a_program_extension() {
        let d = tmp("native-appledouble");
        std::fs::write(d.join("._game.x86_64"), b"\x00\x05\x16\x07AppleDouble").unwrap();
        assert_eq!(native_twin(&d, "game.exe"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn dusklight_never_starts_a_log_that_a_windows_drive_marks_runnable() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("dusklight-log");
        let exe = d.join("Dusklight.app/Contents/MacOS/Dusklight");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, b"#!/bin/sh\nexit 0\n").unwrap();
        let log = d.join("Dusklight.log");
        std::fs::write(&log, b"Dusklight started\n").unwrap();
        // exFAT and NTFS drives give every file the run permission.
        std::fs::set_permissions(&log, std::fs::Permissions::from_mode(0o755)).unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["dusklight.exe","Dusklight.app/Contents/MacOS/Dusklight"]}}"#).unwrap();
        let got = p.command_for(&d, None, &BTreeMap::new(), false).unwrap().0;
        assert_eq!(got, exe);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_runnable_game_pack_never_beats_the_real_program() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("native-pck");
        let elf = d.join("game-nightly.x86_64");
        std::fs::write(&elf, b"\x7fELF\x02\x01\x01").unwrap();
        // A shorter name with fewer words would win, if the run permission alone made a program.
        let pck = d.join("game.pck");
        std::fs::write(&pck, b"GDPC\x02\x00\x00\x00").unwrap();
        std::fs::set_permissions(&pck, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(native_twin(&d, "game.exe"), Some(elf));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_native_twin_is_an_elf_a_windows_zip_left_without_the_run_permission() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("native-elf-no-x");
        let elf = d.join("game");
        std::fs::write(&elf, b"\x7fELF\x02\x01\x01").unwrap();
        std::fs::set_permissions(&elf, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(native_twin(&d, "game.exe"), Some(elf));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_native_build_ignores_a_leftover_windows_exe() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("rl-native-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        // Each file starts the way its kind does: a native program is known by its first bytes.
        for (n, head) in [("parasite-eve-pc.exe", &b"MZ"[..]), ("parasite-eve-pc", &b"\x7fELF\x02\x01\x01"[..])] {
            let p = d.join(n);
            std::fs::write(&p, head).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["parasite-eve-pc.exe"]}}"#).unwrap();
        let picks = BTreeMap::new();
        // A Windows build (through Proton) starts the .exe; a native build starts the native program
        // even when the old .exe from a previous Windows install is still in the folder.
        assert_eq!(p.command_for(&d, None, &picks, true).unwrap().0.file_name().unwrap(), "parasite-eve-pc.exe");
        assert_eq!(p.command_for(&d, None, &picks, false).unwrap().0.file_name().unwrap(), "parasite-eve-pc");
        // The plain call keeps the Windows-first behavior for callers that don't know the build.
        assert_eq!(p.command(&d, None, &picks).unwrap().0.file_name().unwrap(), "parasite-eve-pc.exe");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_program_built_into_a_subfolder_starts_not_the_builder_beside_it() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("twin-subfolder");
        // Longshot's release: the builder at the top, the game it built in Longshot/.
        std::fs::create_dir_all(d.join("Longshot")).unwrap();
        for n in ["longshot-builder", "Longshot/longshot"] {
            let p = d.join(n);
            std::fs::write(&p, b"\x7fELF").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Longshot/longshot"]}}"#).unwrap();
        let exe = p.command_for(&d, None, &BTreeMap::new(), false).unwrap().0;
        assert_eq!(exe, d.join("Longshot").join("longshot"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_dotnet_app_host_starts_through_the_releases_script() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("dotnet-start");
        // The layout of Symphony Recomp's Linux release: the app host, the files that say it's a
        // .NET one, and the run.sh that finds the player's runtime before starting it.
        let host = d.join("sotn");
        std::fs::write(&host, b"\x7fELF").unwrap();
        std::fs::set_permissions(&host, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(d.join("sotn.runtimeconfig.json"), b"{}").unwrap();
        let script = d.join("run.sh");
        std::fs::write(&script, b"#!/bin/sh\nexport DOTNET_ROOT=\"$HOME/.dotnet\"\nexec \"$DIR/sotn\" \"$@\"\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["sotn.exe"]}}"#).unwrap();
        let picks = BTreeMap::new();
        // The host alone finds no runtime; the release's script finds one and passes the profile's
        // arguments on, so that's what Play starts.
        assert_eq!(p.command_for(&d, None, &picks, false).unwrap().0, script);
        // The same when the profile names the Linux host itself rather than its Windows name.
        let by_host: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["sotn"]}}"#).unwrap();
        assert_eq!(by_host.command_for(&d, None, &picks, false).unwrap().0, script);
        // Without a script it's still the host.
        std::fs::remove_file(&script).unwrap();
        assert_eq!(p.command_for(&d, None, &picks, false).unwrap().0, host);
        // A native build is itself, even with a run.sh beside it.
        std::fs::write(&script, b"#!/bin/sh\nexec \"$DIR/sotn\"\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::remove_file(d.join("sotn.runtimeconfig.json")).unwrap();
        assert_eq!(p.command_for(&d, None, &picks, false).unwrap().0, host);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn native_build_arguments_do_not_use_leftover_windows_paths() {
        let dir = tmp("native-arguments");
        std::fs::write(dir.join("game.exe"), b"MZ").unwrap();
        std::fs::write(dir.join("game"), b"\x7fELF").unwrap();
        let copy = dir.join("disc.iso");
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["game.exe"],"args":["{game}","--disc={input:disc}"]}}"#).unwrap();
        p.input_paths.insert("disc".into(), copy.clone());
        let picks = BTreeMap::new();
        let windows = p.command_for(&dir, Some(&copy), &picks, true).unwrap();
        assert_eq!(windows.0, dir.join("game.exe"));
        assert_eq!(windows.1, vec![wine_path(&copy.to_string_lossy()), format!("--disc={}", wine_path(&copy.to_string_lossy()))]);
        let native = p.command_for(&dir, Some(&copy), &picks, false).unwrap();
        assert_eq!(native.0, dir.join("game"));
        assert_eq!(native.1, vec![copy.to_string_lossy().to_string(), format!("--disc={}", copy.display())]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_settings_file_with_nothing_to_set_is_not_made_empty() {
        let dir = tmp("config-nothing-to-set");
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["game.exe"]},
            "config":[{"format":"ini","file":[{"path":"{install}/game.ini"}]}]}"#).unwrap();
        p.prepare(&dir, None).unwrap();
        assert!(!dir.join("game.ini").exists());
    }

    #[test]
    fn a_settings_file_with_new_values_is_made_with_them() {
        let dir = tmp("config-new-values");
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["game.exe"]},
            "config":[{"format":"ini","file":[{"path":"{install}/game.ini"}],"new":{"vsync":"1"}}]}"#).unwrap();
        p.prepare(&dir, None).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("game.ini")).unwrap().trim(), "vsync=1");
    }

    /// What a new game.`format` has in it, made from these `new` values.
    fn made_new(name: &str, format: &str, new: Value) -> String {
        let dir = tmp(name);
        let file = format!("game.{format}");
        let config = serde_json::json!([{ "format": format, "file": [{ "path": format!("{{install}}/{file}") }], "new": new }]);
        let p = crate::plugin_setup::read(&serde_json::json!({ "format": 1, "config": config })).unwrap();
        p.prepare(&dir, None).unwrap();
        std::fs::read_to_string(dir.join(file)).unwrap()
    }

    // Some games write their settings with a byte order mark in front (.NET does).
    #[test]
    fn a_json_settings_file_with_a_byte_order_mark_keeps_what_is_in_it() {
        let dir = tmp("config-bom");
        let config = serde_json::json!([{ "format": "json", "file": [{ "path": "{install}/settings.json" }], "always": { "saves": "here" } }]);
        let p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "config": config })).unwrap();
        std::fs::write(dir.join("settings.json"), "\u{feff}{\"volume\":7}").unwrap();
        p.prepare(&dir, None).unwrap();
        let settings: Value = serde_json::from_slice(&std::fs::read(dir.join("settings.json")).unwrap()).unwrap();
        assert_eq!(settings, serde_json::json!({ "volume": 7, "saves": "here" }));
    }

    #[test]
    fn a_settings_file_that_cannot_be_read_is_left_alone_with_nothing_to_set() {
        let dir = tmp("config-unread");
        let config = serde_json::json!([{ "format": "json", "file": [{ "path": "{install}/game.yml" }], "new": { "a": "1" } }]);
        let p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "config": config })).unwrap();
        std::fs::write(dir.join("game.yml"), "a: 2\nb: 3\n").unwrap();
        p.prepare(&dir, None).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("game.yml")).unwrap(), "a: 2\nb: 3\n");
    }

    #[test]
    fn a_path_taken_out_does_not_stop_a_new_settings_file() {
        let dir = tmp("config-taken-out");
        let config = serde_json::json!([{ "format": "json", "file": [{ "path": "{install}/new.json" }], "ensure": { "a": "1" }, "always": { "rom": "{input:rom}" } }]);
        let p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "config": config })).unwrap();
        p.prepare(&dir, None).unwrap();
        assert!(std::fs::read_to_string(dir.join("new.json")).unwrap().contains("\"a\": 1"));
    }

    #[test]
    fn a_list_in_new_is_a_line_for_each_entry() {
        let text = made_new("config-lines", "ini", serde_json::json!({ "Pad/Down": "S", "Pad/Up": ["Key/W", "Pad/Up", "Key/Z"], "Pad/X": "1" }));
        assert_eq!(text, "[Pad]\nDown=S\nUp=Key/W\nUp=Pad/Up\nUp=Key/Z\nX=1\n");
    }

    #[test]
    fn a_list_in_new_is_only_for_ini_files() {
        assert_eq!(made_new("config-lines-toml", "toml", serde_json::json!({ "a": ["1", "2"], "b": "3" })), "b = 3\n");
    }

    #[test]
    fn an_ini_value_with_a_line_break_is_left_out() {
        let new = serde_json::json!({ "a": "1\nb=2", "c": ["3", "4\rd=5"], "e\nf": "6" });
        assert_eq!(made_new("config-break", "ini", new), "c=3\n");
    }

    #[test]
    fn a_line_break_in_the_key_of_a_second_line_is_left_out() {
        let mut f = File { path: PathBuf::new(), format: "ini".into(), lines: vec!["[S]".into(), "a=1".into()], json: Default::default(), existed: false };
        f.add("S/a\n", "2");
        assert_eq!(f.lines, ["[S]", "a=1"]);
    }

    #[test]
    fn a_list_in_new_leaves_out_a_file_that_is_not_picked() {
        let new = serde_json::json!({ "Discs/Path": ["{input:disc1}", "a.iso", "b.iso"] });
        assert_eq!(made_new("config-lines-input", "ini", new), "[Discs]\nPath=a.iso\nPath=b.iso\n");
    }

    #[test]
    fn a_number_in_new_is_still_said_to_need_text() {
        let said = super::check_release_file(br#"{"format":1,"config":[{"format":"ini","file":[],"new":{"vsync":1}}]}"#).unwrap_err();
        assert!(said.contains("new") && said.contains("should be text"), "{said}");
    }

    #[cfg(unix)]
    #[test]
    fn a_settings_file_gets_the_files_the_player_picked() {
        let dir = tmp("config-inputs");
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"format":"json","file":[{"path":"{install}/config.json"}],
            "new":{"first":"{input:disc1}"},"always":{"second":"{input:disc2}","third":"{input:disc3}"}}]}"#).unwrap();
        p.input_paths.insert("disc1".into(), PathBuf::from("/roms/one.iso"));
        p.input_paths.insert("disc2".into(), PathBuf::from("/roms/two.iso"));
        p.prepare(&dir, None).unwrap();
        let config: Value = serde_json::from_slice(&std::fs::read(dir.join("config.json")).unwrap()).unwrap();
        // Disc 3 isn't picked yet: its key stays out instead of holding the placeholder.
        assert_eq!(config, serde_json::json!({ "first": "/roms/one.iso", "second": "/roms/two.iso" }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_settings_file_in_another_letter_case_gets_the_file_the_player_picked() {
        let dir = tmp("config-inputs-case");
        std::fs::write(dir.join("CONFIG.INI"), "[Paths]\nvsync=1\n").unwrap();
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"format":"ini","file":[{"path":"{install}/config.ini"}],"always":{"Paths/disc":"{input:disc}"}}]}"#).unwrap();
        p.input_paths.insert("disc".into(), PathBuf::from("one.iso"));
        p.prepare(&dir, None).unwrap();
        let files: Vec<PathBuf> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).collect();
        assert_eq!(files.len(), 1, "{files:?}");
        let settings = std::fs::read_to_string(&files[0]).unwrap();
        assert!(settings.contains("vsync=1") && settings.contains("one.iso"), "{settings}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_settings_file_gets_a_picked_file_and_the_id_of_the_players_game() {
        let dir = tmp("config-inputs-game-id");
        let mut p = crate::plugin_setup::read(&serde_json::json!({ "format": 1, "player_games": { "types": ["iso"], "args": ["{game}"] },
            "config": [{ "format": "json", "file": [{ "path": "{install}/config.json" }], "always": { "bios": "{input:bios}", "slot": "saves/{game_id}" } }] })).unwrap();
        p.input_paths.insert("bios".into(), PathBuf::from("bios.bin"));
        let settings = || serde_json::from_slice::<Value>(&std::fs::read(dir.join("config.json")).unwrap()).unwrap();
        // None of the player's games is played: the value for one stays out.
        p.prepare(&dir, None).unwrap();
        assert_eq!(settings(), serde_json::json!({ "bios": "bios.bin" }));
        let mut of_a_game = p.clone();
        of_a_game.set_game_id("gabc01");
        of_a_game.prepare(&dir, None).unwrap();
        assert_eq!(settings(), serde_json::json!({ "bios": "bios.bin", "slot": "saves/gabc01" }));
        // Played without a game again: that value stays, the file no longer picked goes.
        p.input_written = std::mem::take(&mut p.input_paths);
        p.prepare(&dir, None).unwrap();
        assert_eq!(settings(), serde_json::json!({ "slot": "saves/gabc01" }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_that_is_not_picked_any_more_leaves_the_settings_file() {
        for (format, name) in [("json", "config.json"), ("ini", "config.ini"), ("toml", "config.toml")] {
            let dir = tmp(&format!("config-unpicked-{format}"));
            let mut p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "config": [{ "format": format,
                "file": [{ "path": format!("{{install}}/{name}") }], "always": { "Paths/dlc": "{input:dlc}", "Paths/vsync": "1" } }] })).unwrap();
            p.input_paths.insert("dlc".into(), PathBuf::from("dlc.pkg"));
            p.prepare(&dir, None).unwrap();
            assert!(std::fs::read_to_string(dir.join(name)).unwrap().contains("dlc.pkg"), "{format}");
            p.input_written = std::mem::take(&mut p.input_paths);
            p.prepare(&dir, None).unwrap();
            let left = std::fs::read_to_string(dir.join(name)).unwrap();
            assert!(!left.contains("dlc") && left.contains("vsync"), "{format}: {left}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_file_chosen_in_the_game_itself_stays_while_none_is_picked() {
        for (format, name, own) in [
            ("json", "config.json", r#"{ "Paths": { "bios": "D:\\mine.bin" } }"#),
            ("ini", "config.ini", "[Paths]\nbios=D:\\mine.bin\n"),
            ("toml", "config.toml", "[Paths]\nbios = \"D:/mine.bin\"\n"),
        ] {
            let dir = tmp(&format!("config-own-pick-{format}"));
            std::fs::write(dir.join(name), own).unwrap();
            let mut p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "config": [{ "format": format,
                "file": [{ "path": format!("{{install}}/{name}") }], "always": { "Paths/bios": "{input:bios}" } }] })).unwrap();
            p.prepare(&dir, None).unwrap();
            assert_eq!(std::fs::read_to_string(dir.join(name)).unwrap(), own, "{format}: never picked");
            // Also after another file was picked in the launcher once.
            p.input_written.insert("bios".into(), PathBuf::from("D:/picked.bin"));
            p.prepare(&dir, None).unwrap();
            assert_eq!(std::fs::read_to_string(dir.join(name)).unwrap(), own, "{format}: picked once");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_path_the_game_wrote_back_with_other_slashes_is_still_the_picked_one() {
        assert!(super::same_file_value(r#""D:\\bios\\a.bin""#, "D:/bios/a.bin"));
        assert!(super::same_file_value(r"D:\bios\a.bin", "D:/bios/a.bin"));
        assert!(!super::same_file_value(r"D:\bios\b.bin", "D:/bios/a.bin"));
    }

    #[test]
    fn a_failed_placing_leaves_nothing_behind() {
        let dir = tmp("place-fails");
        std::fs::write(dir.join("one"), "1").unwrap();
        let placed = super::all_or_none(|put| {
            put.push(dir.join("one"));
            Err(std::io::Error::other("no room"))
        });
        let left = dir.join("one").exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(placed.is_err() && !left);
    }

    #[test]
    fn a_path_in_the_system_folder_for_programs_data_has_forward_slashes() {
        let dir = tmp("config-appdata");
        let p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"format":"json","file":[{"path":"{install}/config.json"}],"always":{"old":"{appdata}\\Hopper"}}]}"#).unwrap();
        p.prepare(&dir, None).unwrap();
        let config: Value = serde_json::from_slice(&std::fs::read(dir.join("config.json")).unwrap()).unwrap();
        assert!(config["old"].as_str().unwrap().ends_with("/Hopper"), "{config}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn native_build_config_and_environment_use_the_selected_program() {
        let dir = tmp("native-config-env");
        std::fs::write(dir.join("game.exe"), b"MZ").unwrap();
        std::fs::write(dir.join("game"), b"\x7fELF").unwrap();
        let copy = dir.join("disc.iso");
        let mut p: Profile = serde_json::from_str(r#"{"format":1,
            "start":{"program":["game.exe"],"args":["{game}"],"env":{"GAME_DISC":"{game}","NAMED_DISC":"{input:disc}"}},
            "config":[{"format":"json","file":[{"path":"{install}/config.json"}],"always":{"disc":"{game}"}}]
        }"#).unwrap();
        p.input_paths.insert("disc".into(), copy.clone());
        let picks = BTreeMap::new();
        p.windows_build = Some(true);
        p.prepare(&dir, Some(&copy)).unwrap();
        let config = || serde_json::from_slice::<Value>(&std::fs::read(dir.join("config.json")).unwrap()).unwrap();
        assert_eq!(config()["disc"], wine_path(&copy.to_string_lossy()).replace('\\', "/"));
        assert_eq!(p.env_vars(&dir, Some(&copy)), vec![("GAME_DISC".into(), wine_path(&copy.to_string_lossy())), ("NAMED_DISC".into(), wine_path(&copy.to_string_lossy()))]);
        p.windows_build = Some(false);
        p.prepare(&dir, Some(&copy)).unwrap();
        assert_eq!(config()["disc"], copy.to_string_lossy().to_string());
        assert_eq!(p.env_vars(&dir, Some(&copy)), vec![("GAME_DISC".into(), copy.to_string_lossy().to_string()), ("NAMED_DISC".into(), copy.to_string_lossy().to_string())]);
        let native = p.command(&dir, Some(&copy), &picks).unwrap();
        assert_eq!(native.0, dir.join("game"));
        assert_eq!(native.1, vec![copy.to_string_lossy().to_string()]);
        // An explicit Windows choice still overrides the installed preference.
        let windows = p.command_for(&dir, Some(&copy), &picks, true).unwrap();
        assert_eq!(windows.0, dir.join("game.exe"));
        assert_eq!(windows.1, vec![wine_path(&copy.to_string_lossy())]);
        // If only the Windows program remains, fallback arguments must suit that program.
        std::fs::remove_file(dir.join("game")).unwrap();
        assert!(p.through_proton(&dir));
        assert_eq!(p.command(&dir, Some(&copy), &picks).unwrap(), windows);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_windows_script_through_proton_gets_windows_paths() {
        let dir = tmp("script-arguments");
        std::fs::write(dir.join("Launcher.cmd"), b"Game.exe %*").unwrap();
        let copy = dir.join("disc.iso");
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Launcher.cmd"],"args":["{game}"]}}"#).unwrap();
        let (exe, args) = p.command_for(&dir, Some(&copy), &BTreeMap::new(), true).unwrap();
        assert_eq!((exe, args), (dir.join("Launcher.cmd"), vec![wine_path(&copy.to_string_lossy())]));
        assert!(p.through_proton(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_windows_script_with_a_linux_one_beside_it_keeps_linux_paths() {
        let dir = tmp("script-twin");
        std::fs::write(dir.join("Launcher.cmd"), b"Game.exe %*").unwrap();
        std::fs::write(dir.join("launcher.sh"), b"#!/bin/sh\n./game \"$@\"\n").unwrap();
        std::fs::write(dir.join("game"), [b"\x7fELF".as_slice(), &[0; 64]].concat()).unwrap();
        let copy = dir.join("disc.iso");
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Launcher.cmd"],"args":["{game}"]}}"#).unwrap();
        let (exe, args) = p.command_for(&dir, Some(&copy), &BTreeMap::new(), true).unwrap();
        assert_eq!((exe, args), (dir.join("Launcher.cmd"), vec![copy.to_string_lossy().to_string()]));
        assert!(!p.through_proton(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_native_build_of_the_program_it_names_is_not_the_players_own() {
        let dir = tmp("picked-twin");
        std::fs::write(dir.join("Game.x86_64"), b"\x7fELF").unwrap();
        std::fs::write(dir.join("Editor.x86_64"), b"\x7fELF").unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Game.exe"]}}"#).unwrap();
        assert!(p.plays(&dir, &dir.join("Game.x86_64")));
        assert!(!p.plays(&dir, &dir.join("Editor.x86_64")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_native_build_is_the_players_own_when_the_windows_one_plays() {
        let dir = tmp("picked-beside-windows");
        std::fs::write(dir.join("Game.exe"), b"MZ").unwrap();
        std::fs::write(dir.join("Game.x86_64"), b"\x7fELF").unwrap();
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Game.exe"]}}"#).unwrap();
        p.windows_build = Some(true);
        assert!(!p.plays(&dir, &dir.join("Game.x86_64")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_second_settings_file_is_not_written_into_the_first() {
        let dir = tmp("two-configs");
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["game.exe"]},"config":[
            {"format":"json","file":[{"path":"{install}/a.cfg.json"}],"always":{"one":"1"}},
            {"format":"json","file":[{"path":"{install}/b.cfg.json"}],"always":{"two":"2"}}]}"#).unwrap();
        p.prepare(&dir, None).unwrap();
        assert!(!std::fs::read_to_string(dir.join("a.cfg.json")).unwrap().contains("two"));
        assert!(std::fs::read_to_string(dir.join("b.cfg.json")).unwrap().contains("two"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_are_written_to_the_file_they_are_read_from() {
        let dir = tmp("config-other-case");
        std::fs::write(dir.join("Game.INI"), "vsync=0\n").unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["game.exe"]},
            "config":[{"format":"ini","file":[{"path":"{install}/game.ini"}],"always":{"vsync":"1"}}]}"#).unwrap();
        p.prepare(&dir, None).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Game.INI")).unwrap().trim(), "vsync=1");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_games_through_proton_get_windows_paths() {
        assert_eq!(wine_path("/home/deck/Games/AC6/disc.iso"), r"Z:\home\deck\Games\AC6\disc.iso");
    }

    #[test]
    fn settings_file_under_another_name() {
        let d = std::env::temp_dir().join(format!("rl-near-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        assert!(super::near_config(&d.join("starship.cfg.json"), &[]).is_none());
        std::fs::write(d.join("Starship2.cfg.json"), "{}").unwrap();
        assert_eq!(super::near_config(&d.join("starship.cfg.json"), &[]), Some(d.join("Starship2.cfg.json")));
        std::fs::write(d.join("PORT_SETTINGS.INI"), "").unwrap();
        assert_eq!(super::near_config(&d.join("port_settings.ini"), &[]), Some(d.join("PORT_SETTINGS.INI")));
        let _ = std::fs::remove_dir_all(&d);
    }

    use super::*;

    /// The project's own file in a folder, else the catalog's (no `launcher_from`: as before).
    fn find_own(dir: &Path, _repo: &str, entry: &Value) -> Option<Profile> {
        find_as_written(dir, "", entry, crate::assets::os_now())
    }

    fn release_entry() -> Value {
        serde_json::json!({
            "tag": "v2", "launcher_from": "release",
            "launcher": { "format": 1, "start": { "program": ["game"] }, "settings": [] },
        })
    }

    #[test]
    fn the_release_file_counts_for_its_own_release_only() {
        let e = release_entry();
        let p = find(Path::new(""), "", &e, crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::Release);
        assert!(p.origin.project());
        // Installed: the same release, yes; an older one without a file of its own, never.
        assert_eq!(find(Path::new(""), "v2", &e, crate::assets::os_now()).unwrap().origin, Origin::Release);
        assert!(find(Path::new(""), "v1", &e, crate::assets::os_now()).is_none());
    }

    #[test]
    fn a_catalog_profile_that_doesnt_say_its_the_releases_isnt_used() {
        let old = serde_json::json!({ "tag": "v2", "launcher": { "format": 1, "start": { "program": ["game"] } } });
        assert!(find(Path::new(""), "", &old, crate::assets::os_now()).is_none());
        let store = serde_json::json!({ "tag": "v2", "launcher_from": "store", "launcher": { "format": 1, "start": { "program": ["game"] } } });
        assert!(find(Path::new(""), "", &store, crate::assets::os_now()).is_none());
        let boot = serde_json::json!({ "tag": "v2", "boot": { "start": "game.exe", "files": { "how": "flag", "flag": "--game", "accepts": "folder" } } });
        assert!(find(Path::new(""), "", &boot, crate::assets::os_now()).is_none());
    }

    #[test]
    fn our_profile_applies_only_to_the_release_it_is_pinned_to() {
        let e = serde_json::json!({ "tag": "v2", "ours": { "tag": "v2", "profile": { "format": 1, "start": { "program": ["game.exe"] } } } });
        assert_eq!(find(Path::new(""), "", &e, crate::assets::os_now()).unwrap().origin, Origin::Ours);
        assert_eq!(find(Path::new(""), "v2", &e, crate::assets::os_now()).unwrap().origin, Origin::Ours);
        assert!(find(Path::new(""), "v1", &e, crate::assets::os_now()).is_none());
        let moved = serde_json::json!({ "tag": "v3", "ours": e["ours"].clone() });
        assert!(find(Path::new(""), "", &moved, crate::assets::os_now()).is_none());
    }

    // LARP from the RecompLauncher backup: installed as 1.3.1, the catalog and ours say v1.3.1.
    fn larp_entry() -> Value {
        let start = serde_json::json!({ "program": ["bin/larp.exe"], "args": ["run", "--execute"] });
        serde_json::json!({ "tag": "v1.3.1", "ours": { "tag": "v1.3.1", "profile": { "format": 1, "start": start } } })
    }

    fn larp_args() -> Option<Vec<String>> {
        Some(vec!["run".to_string(), "--execute".to_string()])
    }

    #[test]
    fn a_release_saved_without_its_v_gets_ours_pinned_to_it() {
        let p = find(Path::new(""), "1.3.1", &larp_entry(), "windows").unwrap();
        assert_eq!((p.origin, p.start.map(|s| s.args)), (Origin::Ours, larp_args()));
    }

    #[test]
    fn an_install_saved_without_its_v_gets_ours_pinned_to_it() {
        let g = crate::library::Installed { id: "larp".into(), tag: "1.3.1".into(), ..Default::default() };
        assert_eq!(find_for(&g, &larp_entry()).map(|p| p.origin), Some(Origin::Ours));
    }

    #[test]
    fn an_install_saved_without_its_v_keeps_ours_for_when_a_newer_release_is_out() {
        let g = crate::library::Installed { id: "larp".into(), tag: "1.3.1".into(), ..Default::default() };
        let kept = copies_to_keep(&g, &larp_entry()).unwrap();
        assert_eq!(kept.ours_file.as_ref().and_then(|o| o["tag"].as_str()), Some("v1.3.1"));
        let g = crate::library::Installed { ours_file: kept.ours_file, ..g };
        let newer = serde_json::json!({ "tag": "v1.4", "ours": { "tag": "v1.4", "profile": { "format": 1, "start": { "program": ["other.exe"] } } } });
        assert_eq!(find_for(&g, &newer).and_then(|p| p.start).map(|s| s.args), larp_args());
    }

    #[test]
    fn another_release_without_a_v_is_still_another_release() {
        assert!(find(Path::new(""), "1.3.0", &larp_entry(), "windows").is_none());
    }

    #[test]
    fn a_release_saved_without_its_v_gets_the_projects_own_file_from_the_catalog() {
        let theirs = serde_json::json!({ "tag": "v2", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] } } });
        assert_eq!(find(Path::new(""), "2", &theirs, "windows").map(|p| p.origin), Some(Origin::Release));
    }

    /// A project that wants no launcher support still gets its Mods tab from us: `mods` alone, and
    /// the game starts, and asks for its own files, as it does without a profile.
    // Our profile pinned to v1; the Linux build comes from a release of its own, v0.9-linux.
    fn ours_and_a_linux_release() -> Value {
        serde_json::json!({ "tag": "v1", "linux_tag": "v0.9-linux", "ours": { "tag": "v1", "profile": { "format": 1, "mods": { "loader": "otr", "stores": { "gamebanana": 5 } } } } })
    }

    #[test]
    fn ours_is_on_a_build_from_its_release_before_and_after_install() {
        let e = ours_and_a_linux_release();
        assert_eq!(find(Path::new(""), "", &e, "windows").map(|p| p.origin), Some(Origin::Ours));
        assert_eq!(find(Path::new(""), "v1", &e, "windows").map(|p| p.origin), Some(Origin::Ours));
    }

    #[test]
    fn a_build_from_another_release_gets_only_the_mods_of_ours_before_and_after_install() {
        let e = ours_and_a_linux_release();
        for tag in ["", "v0.9-linux"] {
            let p = find(Path::new(""), tag, &e, "linux").unwrap();
            assert_eq!(p.origin, Origin::None);
            assert_eq!(p.ours_parts, ["mods"]);
        }
    }

    #[test]
    fn our_profile_can_have_only_mods() {
        let e = serde_json::json!({ "tag": "v2", "ours": { "tag": "v2", "profile": { "format": 1, "mods": { "loader": "otr", "stores": { "gamebanana": 5 } } } } });
        let p = find(Path::new(""), "v2", &e, crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::Ours);
        assert!(p.start.is_none() && p.inputs.is_empty());
        assert!(!p.easy_setup());
        assert_eq!(crate::mods::source(&p).unwrap().gamebanana, 5);
    }

    /// Ours pinned to v2 with a setup and mods (Zelda 64's real `mods`); the release players get is v2.
    fn ours_pinned_to_v2() -> Value {
        let mods = serde_json::json!({ "loader": "nrm", "data": "Zelda64Recompiled", "stores": { "thunderstore": "zelda-64-recompiled", "gamebanana": 21763 } });
        let profile = serde_json::json!({ "format": 1, "start": { "args": ["--x"] }, "saves": ["{data}/saves"], "mods": mods });
        serde_json::json!({ "tag": "v2", "ours": { "tag": "v2", "profile": profile } })
    }

    #[test]
    fn an_older_release_keeps_the_mods_of_ours_pinned_to_a_newer_one() {
        let p = find(Path::new(""), "v1", &ours_pinned_to_v2(), crate::assets::os_now()).unwrap();
        let src = crate::mods::source(&p).unwrap();
        assert_eq!((src.community.as_str(), src.gamebanana), ("zelda-64-recompiled", 21763));
        assert_eq!(src.loader, crate::gamebanana::Loader::Nrm { data: "Zelda64Recompiled".into() });
    }

    #[test]
    fn an_older_release_gets_nothing_else_of_ours_pinned_to_a_newer_one() {
        let p = find(Path::new(""), "v1", &ours_pinned_to_v2(), crate::assets::os_now()).unwrap();
        assert!(p.start.is_none() && p.saves.is_empty() && p.inputs.is_empty());
        assert!(!p.easy_setup());
        assert!(p.settings.is_empty() && p.prepare.is_none());
    }

    #[test]
    fn an_older_release_credits_only_the_mods_to_us() {
        let p = find(Path::new(""), "v1", &ours_pinned_to_v2(), crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::None);
        assert_eq!(p.ours_parts, ["mods"]);
    }

    #[test]
    fn an_older_release_whose_file_has_no_mods_gets_ours_and_is_credited_for_mods_only() {
        let mut e = ours_pinned_to_v2();
        e["launcher_from"] = Value::String("release".into());
        e["launcher"] = serde_json::json!({ "format": 1 });
        e["tag"] = Value::String("v1".into());
        e["ours"]["tag"] = Value::String("v2".into());
        let p = find(Path::new(""), "v1", &e, crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::Release);
        assert_eq!(p.ours_parts, ["mods"]);
        assert!(p.saves.is_empty());
    }

    #[test]
    fn a_release_whose_own_file_says_no_mods_keeps_ours_out() {
        let d = tmp("mods-false");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"mods":false}"#).unwrap();
        assert!(crate::mods::source(&find(&d, "v1", &ours_pinned_to_v2(), crate::assets::os_now()).unwrap()).is_none());
    }

    #[test]
    fn a_releases_own_mods_loader_wins_over_ours_for_another_release() {
        let d = tmp("mods-own-loader");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"mods":{"loader":"otr"}}"#).unwrap();
        let p = find(&d, "v1", &ours_pinned_to_v2(), crate::assets::os_now()).unwrap();
        assert_eq!(crate::mods::source(&p).unwrap().loader, crate::gamebanana::Loader::Otr);
        assert_eq!(p.ours_parts, ["mods.data", "mods.stores"]);
    }

    #[test]
    fn where_ours_puts_mods_comes_along_for_another_release() {
        let mut e = ours_pinned_to_v2();
        e["ours"]["profile"]["folders"] = serde_json::json!({ "mods": [{ "path": "{install}/mods" }], "saves": [{ "path": "{install}/saves" }] });
        let p = find(Path::new(""), "v1", &e, crate::assets::os_now()).unwrap();
        assert!(p.folders.contains_key("mods") && !p.folders.contains_key("saves"));
        assert_eq!(p.ours_parts, ["mods", "folders.mods"]);
    }

    /// Ours pinned to v2, its mods going in `{install}/mods`.
    fn ours_with_a_mods_folder() -> Value {
        let mut e = ours_pinned_to_v2();
        e["ours"]["profile"]["folders"] = serde_json::json!({ "mods": [{ "path": "{install}/mods" }] });
        e
    }

    #[test]
    fn a_release_naming_other_folders_gets_ours_mods_folder_beside_them() {
        let d = tmp("mods-beside-saves");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"folders":{"saves":[{"path":"{install}/saves"}]}}"#).unwrap();
        let p = find(&d, "v1", &ours_with_a_mods_folder(), crate::assets::os_now()).unwrap();
        assert!(p.folders.contains_key("saves") && p.folders.contains_key("mods"));
        assert_eq!(p.ours_parts, ["mods", "folders.mods"]);
    }

    #[test]
    fn a_release_naming_its_own_mods_folder_keeps_it() {
        let d = tmp("mods-own-folder");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"folders":{"mods":[{"path":"{install}/mine"}]}}"#).unwrap();
        let p = find(&d, "v1", &ours_with_a_mods_folder(), crate::assets::os_now()).unwrap();
        assert_eq!(p.folders["mods"][0].path, "{install}/mine");
        assert_eq!(p.ours_parts, ["mods"]);
    }

    #[test]
    fn a_release_with_its_own_mods_gets_no_mods_folder_from_ours() {
        let d = tmp("mods-own-no-folder");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"mods":{"loader":"otr","stores":{"gamebanana":5}}}"#).unwrap();
        let p = find(&d, "v1", &ours_with_a_mods_folder(), crate::assets::os_now()).unwrap();
        assert!(!p.folders.contains_key("mods"));
    }

    #[test]
    fn a_release_that_says_no_mods_gets_no_mods_folder_from_ours() {
        let d = tmp("mods-false-no-folder");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"mods":false}"#).unwrap();
        let p = find(&d, "v1", &ours_with_a_mods_folder(), crate::assets::os_now()).unwrap();
        assert!(!p.folders.contains_key("mods"));
        assert!(p.ours_parts.is_empty());
    }

    /// v1 installed with ours pinned to v1 kept (`kept_profile`); the catalog has moved on to ours
    /// pinned to v2, with mods.
    fn kept_ours(kept_profile: Value) -> (crate::library::Installed, Value) {
        let g = crate::library::Installed { id: "x".into(), tag: "v1".into(), ours_file: Some(serde_json::json!({ "tag": "v1", "profile": kept_profile })), ..Default::default() };
        (g, ours_pinned_to_v2())
    }

    #[test]
    fn a_kept_copy_of_ours_from_before_it_had_mods_gets_the_catalogs_mods() {
        let (g, e) = kept_ours(serde_json::json!({ "format": 1, "saves": ["{data}/kept"] }));
        let p = find_for(&g, &e).unwrap();
        assert_eq!(crate::mods::source(&p).map(|s| s.gamebanana), Some(21763));
        assert_eq!(p.saves.len(), 1);
    }

    #[test]
    fn a_kept_copy_of_ours_that_says_no_mods_stays_without() {
        let (g, e) = kept_ours(serde_json::json!({ "format": 1, "mods": false }));
        assert!(crate::mods::source(&find_for(&g, &e).unwrap()).is_none());
    }

    #[test]
    fn mods_are_read_from_the_folders_own_file() {
        let d = tmp("mods-folder");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"mods":{"loader":"otr","stores":{"gamebanana":5}}}"#).unwrap();
        assert_eq!(crate::mods::source(&find(&d, "v1", &Value::Null, crate::assets::os_now()).unwrap()).unwrap().gamebanana, 5);
    }

    #[test]
    fn mods_are_read_from_the_catalogs_copy_of_the_release() {
        let mut e = release_entry();
        e["launcher"]["mods"] = serde_json::json!({ "loader": "otr", "stores": { "gamebanana": 5 } });
        assert_eq!(crate::mods::source(&find(Path::new(""), "", &e, crate::assets::os_now()).unwrap()).unwrap().gamebanana, 5);
    }

    /// A project file that names its store the old way (beside its settings), and ours that names it
    /// in `stores`: nsmbu-recomp's real `mods`.
    fn old_store_and_ours() -> Value {
        let mut e = release_entry();
        e["launcher"]["mods"] = serde_json::json!({ "gamebanana": 6391, "loader": "hmm", "user": "NSMBU" });
        e["ours"] = serde_json::json!({ "tag": "v2", "profile": { "format": 1, "mods": { "loader": "otr", "stores": { "gamebanana": 6391 } } } });
        e
    }

    #[test]
    fn our_profile_adds_the_store_the_projects_mods_leaves_out() {
        let p = find(Path::new(""), "", &old_store_and_ours(), crate::assets::os_now()).unwrap();
        assert_eq!(crate::mods::source(&p).unwrap().gamebanana, 6391);
    }

    #[test]
    fn the_projects_own_mods_settings_stay_theirs() {
        let p = find(Path::new(""), "", &old_store_and_ours(), crate::assets::os_now()).unwrap();
        assert_eq!(crate::mods::source(&p).unwrap().loader, crate::gamebanana::Loader::Hmm { user: "NSMBU".into() });
    }

    #[test]
    fn our_profile_says_what_a_folder_mods_files_start_with() {
        let mut e = release_entry();
        let mods = serde_json::json!({ "loader": "folder", "starts_with": ["cars"], "stores": { "gamebanana": 5199 } });
        e["ours"] = serde_json::json!({ "tag": "v2", "profile": { "format": 1, "mods": mods, "folders": { "mods": [{ "path": "{install}/mods" }] } } });
        let p = find(Path::new(""), "", &e, crate::assets::os_now()).unwrap();
        let crate::gamebanana::Loader::Folder { starts_with } = crate::mods::source(&p).unwrap().loader else { panic!("not the folder loader") };
        assert_eq!(starts_with, ["cars"]);
    }

    #[test]
    fn launcher_support_says_ours_gave_the_store() {
        let p = find(Path::new(""), "", &old_store_and_ours(), crate::assets::os_now()).unwrap();
        assert_eq!(p.ours_parts, ["mods.stores"]);
    }

    #[test]
    fn a_project_that_says_no_mods_gets_none_from_ours() {
        for no in [Value::Null, Value::Bool(false)] {
            let mut e = old_store_and_ours();
            e["launcher"]["mods"] = no.clone();
            let p = find(Path::new(""), "", &e, crate::assets::os_now()).unwrap();
            assert_eq!(crate::mods::source(&p), None, "{no}");
        }
    }

    #[test]
    fn our_profile_only_fills_what_the_projects_file_lacks() {
        let mut e = release_entry();
        e["ours"] = serde_json::json!({ "tag": "v2", "profile": { "format": 1, "start": { "program": ["ours.exe"] }, "settings": [{ "id": "x", "label": "X" }], "saves": ["{local}/Game"] } });
        let p = find(Path::new(""), "", &e, crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::Release);
        assert_eq!(p.start.unwrap().program, ["game"]);
        assert!(p.settings.is_empty(), "the project's own (empty) settings stay theirs");
        assert_eq!(p.saves, ["{local}/Game"]);
        assert_eq!(p.ours_parts, ["saves"]);
    }

    /// A catalog entry whose project ships its file only in the Windows download.
    fn windows_only_entry() -> Value {
        serde_json::json!({
            "tag": "v2", "launcher": null,
            "launcher_for": { "windows": { "format": 1, "start": { "program": ["win.exe"] } } },
        })
    }

    /// The program of the file a build gets before install, and of one installed at `tag`.
    fn program_of(tag: &str, entry: &Value, build_os: &str) -> Option<String> {
        find(Path::new(""), tag, entry, build_os).map(|p| p.start.unwrap().program[0].clone())
    }

    #[test]
    fn a_file_for_windows_counts_for_the_windows_build() {
        let p = find(Path::new(""), "", &windows_only_entry(), "windows").unwrap();
        assert_eq!(p.origin, Origin::Release);
        assert_eq!(p.start.unwrap().program, ["win.exe"]);
        assert_eq!(program_of("v2", &windows_only_entry(), "windows").as_deref(), Some("win.exe"));
    }

    #[test]
    fn a_file_for_windows_never_counts_for_a_linux_or_mac_build() {
        assert!(find(Path::new(""), "", &windows_only_entry(), "linux").is_none());
        assert!(find(Path::new(""), "", &windows_only_entry(), "macos").is_none());
    }

    #[test]
    fn a_mac_build_gets_the_file_of_the_mac_download() {
        let mut e = windows_only_entry();
        e["launcher_for"]["macos"] = serde_json::json!({ "format": 1, "start": { "program": ["Game.app"] } });
        assert_eq!(program_of("", &e, "macos").as_deref(), Some("Game.app"));
        assert_eq!(program_of("", &e, "windows").as_deref(), Some("win.exe"));
    }

    /// An entry whose file for every system starts these programs, with a setup step of the same.
    fn shared_entry(programs: &[&str]) -> Value {
        serde_json::json!({
            "tag": "v2", "launcher_from": "release",
            "launcher": { "format": 1, "start": { "program": programs }, "prepare": { "program": programs }, "saves": ["{appdata}/Game"] },
        })
    }

    #[test]
    fn a_mac_build_gets_nothing_from_a_file_with_only_windows_programs_and_appimages() {
        for programs in [&["Game.exe", "game-x86_64.AppImage"][..], &["Game.EXE", "setup.bat", "setup.cmd"], &["GAME.APPIMAGE"]] {
            assert!(find(Path::new(""), "", &shared_entry(programs), "macos").is_none(), "{programs:?}");
            assert!(find(Path::new(""), "v2", &shared_entry(programs), "macos").is_none(), "{programs:?}");
        }
    }

    #[test]
    fn a_windows_or_linux_build_still_gets_a_file_with_nothing_for_a_mac() {
        let e = shared_entry(&["Game.exe", "game-x86_64.AppImage"]);
        for os in ["windows", "linux"] {
            let p = find(Path::new(""), "", &e, os).unwrap();
            assert_eq!(p.start.unwrap().program, ["Game.exe", "game-x86_64.AppImage"], "{os}");
            assert!(p.prepare.is_some(), "{os}");
            assert_eq!(p.saves, ["{appdata}/Game"], "{os}");
        }
    }

    #[test]
    fn a_mac_build_keeps_a_file_that_may_have_a_mac_program() {
        for mac in ["Game.app", "Game.app/Contents/MacOS/Game", "bounce", "game.sh", "setup.command", "pd.x86_64"] {
            let p = find(Path::new(""), "", &shared_entry(&["Game.exe", mac]), "macos").unwrap();
            assert_eq!(p.start.unwrap().program, ["Game.exe", mac]);
        }
    }

    #[test]
    fn a_mac_setup_step_is_enough_to_keep_the_file() {
        let mut e = shared_entry(&["Game.exe"]);
        e["launcher"]["prepare"]["program"] = serde_json::json!(["setup.sh"]);
        assert!(find(Path::new(""), "", &e, "macos").is_some());
    }

    #[test]
    fn a_file_that_names_no_program_still_counts_on_a_mac() {
        let e = serde_json::json!({ "tag": "v2", "launcher_from": "release", "launcher": { "format": 1, "saves": ["{appdata}/Game"] } });
        assert_eq!(find(Path::new(""), "", &e, "macos").unwrap().saves, ["{appdata}/Game"]);
    }

    #[test]
    fn a_mac_downloads_own_file_counts_when_the_shared_one_cant_start_there() {
        let mut e = shared_entry(&["Game.exe", "game.AppImage"]);
        e["launcher_for"] = serde_json::json!({ "macos": { "format": 1, "start": { "program": ["Game.app"] } } });
        assert_eq!(program_of("", &e, "macos").as_deref(), Some("Game.app"));
        assert_eq!(program_of("", &e, "windows").as_deref(), Some("Game.exe"));
        assert_eq!(program_of("", &e, "linux").as_deref(), Some("Game.exe"));
    }

    #[test]
    fn a_mac_downloads_own_file_may_name_only_the_windows_program() {
        let e = serde_json::json!({ "tag": "v2", "launcher": null, "launcher_for": { "macos": { "format": 1, "start": { "program": ["Game.exe"] } } } });
        assert_eq!(program_of("", &e, "macos").as_deref(), Some("Game.exe"));
    }

    #[test]
    fn an_installed_mac_builds_own_file_wins_over_a_shared_one_that_cant_start_there() {
        let d = std::env::temp_dir().join(format!("rl-mac-own-file-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("recomplauncher.json"), r#"{ "format": 1, "start": { "program": ["Game.app"] } }"#).unwrap();
        let p = find(&d, "v2", &shared_entry(&["Game.exe", "game.AppImage"]), "macos").unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(p.origin, Origin::Folder);
        assert_eq!(p.start.unwrap().program, ["Game.app"]);
    }

    /// An install at v2 that kept this release file, for one system's build or ("") for every one.
    fn install_that_kept(programs: &[&str], only_for: &str) -> crate::library::Installed {
        let file = shared_entry(programs)["launcher"].clone();
        crate::library::Installed { tag: "v2".into(), release_file: Some(file), release_file_for: only_for.into(), ..Default::default() }
    }

    #[test]
    fn a_kept_shared_file_that_cant_start_on_a_mac_isnt_used_there() {
        let g = install_that_kept(&["Game.exe", "game.AppImage"], "");
        assert!(kept_file(&g, "macos").is_none());
        assert!(kept_file(&g, "windows").is_some());
        assert!(kept_file(&g, "linux").is_some());
    }

    #[test]
    fn a_file_kept_from_the_mac_download_may_name_only_the_windows_program() {
        let g = install_that_kept(&["Game.exe"], "macos");
        let mut entry = shared_entry(&["New.exe", "new.AppImage"]);
        entry["macos_tag"] = "v3-mac".into();
        put_back(&mut entry, kept_file(&g, "macos").unwrap(), &g.release_file_for);
        assert_eq!(program_of("v2", &entry, "macos").as_deref(), Some("Game.exe"));
    }

    #[test]
    fn a_mac_build_has_no_file_from_the_release_its_own_build_comes_from() {
        let mut e = shared_entry(&["Game.exe", "game.AppImage"]);
        e["macos_tag"] = "v2-mac".into();
        assert_eq!(file_release(&e, "macos"), "v2-mac");
        assert_eq!(file_release(&e, "windows"), "v2");
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn an_installed_mac_build_drops_the_shared_file_it_kept_and_its_games() {
        let g = install_that_kept(&["Game.exe", "game.AppImage"], "");
        let mut e = shared_entry(&["Game.exe", "game.AppImage"]);
        e["launcher"]["games"] = serde_json::json!([{ "id": "one" }, { "id": "two" }]);
        assert!(find_for(&g, &e).is_none());
        assert!(catalog_games(&g, &e).is_none());
        assert!(copies_to_keep(&g, &e).unwrap().release_file.is_none());
        // The same with the list at a newer release.
        e["tag"] = "v3".into();
        assert!(find_for(&g, &e).is_none());
        assert!(catalog_games(&g, &e).is_none());
    }

    #[test]
    fn the_window_gets_the_list_without_the_files_a_mac_cant_use() {
        let good = shared_entry(&["Game.exe", "Game.app"]);
        let list = serde_json::json!({ "apps": [shared_entry(&["Game.exe", "game.AppImage"]), good, windows_only_entry()] });
        let mut mac = list.clone();
        drop_unusable_files(&mut mac, "macos");
        assert!(mac["apps"][0]["launcher"].is_null());
        assert_eq!(mac["apps"][1], list["apps"][1]);
        assert_eq!(mac["apps"][2], list["apps"][2]);
        for os in ["windows", "linux"] {
            let mut same = list.clone();
            drop_unusable_files(&mut same, os);
            assert_eq!(same, list, "{os}");
        }
    }

    #[test]
    fn the_file_good_for_every_system_wins_over_one_for_a_system() {
        let mut e = release_entry();
        e["launcher_for"] = windows_only_entry()["launcher_for"].clone();
        assert_eq!(program_of("", &e, "windows").as_deref(), Some("game"));
    }

    #[test]
    fn a_systems_file_counts_for_its_own_release_only() {
        assert!(find(Path::new(""), "v1", &windows_only_entry(), "windows").is_none());
        let mut untagged = windows_only_entry();
        untagged["tag"] = Value::Null;
        assert!(find(Path::new(""), "", &untagged, "windows").is_none());
    }

    #[test]
    fn the_folders_own_file_wins_over_a_systems_file() {
        let d = std::env::temp_dir().join(format!("rl-launcher-for-folder-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("recomplauncher.json"), r#"{ "format": 1, "start": { "program": ["own.exe"] } }"#).unwrap();
        let p = find(&d, "v2", &windows_only_entry(), "windows").unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(p.origin, Origin::Folder);
        assert_eq!(p.start.unwrap().program, ["own.exe"]);
    }

    #[test]
    fn a_systems_file_in_an_unknown_format_isnt_used() {
        let mut e = windows_only_entry();
        e["launcher_for"]["windows"]["format"] = 2.into();
        assert!(find(Path::new(""), "", &e, "windows").is_none());
    }

    #[test]
    fn a_linux_build_with_a_release_of_its_own_gets_that_releases_file() {
        let mut e = windows_only_entry();
        e["linux_tag"] = "v2-linux".into();
        e["launcher_for"]["linux"] = serde_json::json!({ "format": 1, "start": { "program": ["game.sh"] } });
        assert_eq!(program_of("", &e, "linux").as_deref(), Some("game.sh"));
        assert_eq!(program_of("v2-linux", &e, "linux").as_deref(), Some("game.sh"));
        assert_eq!(program_of("v2", &e, "linux"), None);
        // The Windows build, through Proton too, is the listed release's.
        assert_eq!(program_of("v2", &e, "windows").as_deref(), Some("win.exe"));
        assert_eq!(program_of("v2-linux", &e, "windows"), None);
    }

    /// An installed Windows build (`proton` makes it one on Linux too).
    fn windows_install(tag: &str) -> crate::library::Installed {
        crate::library::Installed { id: "x".into(), tag: tag.into(), proton: true, ..Default::default() }
    }

    /// Keeps the catalog's copies with the install, as the launcher does when it reads the list.
    fn keep(g: &mut crate::library::Installed, entry: &Value) {
        let kept = copies_to_keep(g, entry).unwrap();
        g.release_file = kept.release_file;
        g.release_file_for = kept.release_file_for;
        g.ours_file = kept.ours_file;
    }

    #[test]
    fn an_install_keeps_its_builds_file_when_a_newer_release_is_out() {
        let mut g = windows_install("v2");
        keep(&mut g, &windows_only_entry());
        assert_eq!(g.release_file_for, "windows");
        assert!(copies_to_keep(&g, &windows_only_entry()).is_none(), "nothing new the second time");
        let mut v3 = windows_only_entry();
        v3["tag"] = "v3".into();
        v3["launcher_for"]["windows"]["start"]["program"] = serde_json::json!(["new.exe"]);
        assert_eq!(find_for(&g, &v3).unwrap().start.unwrap().program, ["win.exe"]);
        assert!(copies_to_keep(&g, &v3).is_none(), "the catalog at another release keeps nothing");
    }

    #[test]
    fn our_kept_profile_never_brings_in_a_newer_releases_file() {
        let profile = serde_json::json!({ "format": 1, "start": { "program": ["ours.exe"] } });
        let v1 = serde_json::json!({ "tag": "v1", "ours": { "tag": "v1", "profile": profile } });
        let mut g = windows_install("v1");
        keep(&mut g, &v1);
        let mut v2 = release_entry();
        v2["launcher"]["saves"] = serde_json::json!(["{local}/New"]);
        let p = find_for(&g, &v2).unwrap();
        assert_eq!(p.origin, Origin::Ours);
        assert_eq!(p.start.unwrap().program, ["ours.exe"]);
        assert!(p.saves.is_empty());
    }

    #[test]
    fn our_kept_profile_never_brings_in_a_newer_releases_systems_file() {
        let mut v2 = serde_json::json!({ "tag": "v2" });
        v2["ours"] = serde_json::json!({ "tag": "v2", "profile": { "format": 1, "start": { "program": ["ours.exe"] } } });
        let mut g = windows_install("v2");
        keep(&mut g, &v2);
        let mut v3 = windows_only_entry();
        v3["tag"] = "v3".into();
        let p = find_for(&g, &v3).unwrap();
        assert_eq!(p.origin, Origin::Ours);
        assert_eq!(p.start.unwrap().program, ["ours.exe"]);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn a_file_kept_for_the_windows_build_isnt_used_after_changing_to_the_linux_one() {
        let mut g = windows_install("v2");
        keep(&mut g, &windows_only_entry());
        g.proton = false;
        let mut v3 = windows_only_entry();
        v3["tag"] = "v3".into();
        assert!(find_for(&g, &v3).is_none(), "the same release, but another build");
        assert!(find_for(&g, &windows_only_entry()).is_none());
        // The list still at that release: the Windows file goes, and nothing stands in for it.
        keep(&mut g, &windows_only_entry());
        assert!(g.release_file.is_none() && g.release_file_for.is_empty());
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn an_installed_linux_build_at_its_own_release_keeps_that_releases_file() {
        let mut e = windows_only_entry();
        e["linux_tag"] = "v2-linux".into();
        e["launcher_for"]["linux"] = serde_json::json!({ "format": 1, "start": { "program": ["game.sh"] } });
        let mut g = crate::library::Installed { tag: "v2-linux".into(), ..Default::default() };
        assert_eq!(find_for(&g, &e).unwrap().start.unwrap().program, ["game.sh"]);
        keep(&mut g, &e);
        // Its next Linux release is out, with the listed release unchanged.
        e["linux_tag"] = "v3-linux".into();
        e["launcher_for"]["linux"]["start"]["program"] = serde_json::json!(["new.sh"]);
        assert_eq!(find_for(&g, &e).unwrap().start.unwrap().program, ["game.sh"]);
        assert!(copies_to_keep(&g, &e).is_none());
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn an_installed_linux_build_keeps_its_file_when_the_next_linux_release_has_none() {
        // The Linux build comes from the listed release, v2, until it gets one of its own.
        let mut e = windows_only_entry();
        e["launcher_for"]["linux"] = serde_json::json!({ "format": 1, "start": { "program": ["game.sh"] } });
        let mut g = crate::library::Installed { tag: "v2".into(), ..Default::default() };
        keep(&mut g, &e);
        e["linux_tag"] = "v3-linux".into();
        e["launcher_for"].as_object_mut().unwrap().remove("linux");
        assert_eq!(find_for(&g, &e).unwrap().start.unwrap().program, ["game.sh"]);
        assert!(copies_to_keep(&g, &e).is_none());
    }

    #[test]
    fn an_installed_builds_games_come_from_its_systems_file() {
        let mut e = windows_only_entry();
        e["launcher_for"]["windows"]["games"] = serde_json::json!([{ "id": "one" }, { "id": "two" }]);
        assert_eq!(catalog_games(&windows_install("v2"), &e).unwrap().as_array().unwrap().len(), 2);
        assert!(catalog_games(&windows_install("v1"), &e).is_none());
        assert!(catalog_games(&windows_install(""), &e).is_some(), "with no release known, the listed one's");
    }

    #[test]
    fn an_older_installs_games_come_from_the_file_it_kept() {
        let mut v2 = release_entry();
        v2["launcher"]["games"] = serde_json::json!([{ "id": "old" }]);
        let mut g = windows_install("v2");
        keep(&mut g, &v2);
        let mut v3 = v2.clone();
        v3["tag"] = "v3".into();
        v3["launcher"]["games"] = serde_json::json!([{ "id": "new" }]);
        assert_eq!(catalog_games(&g, &v3).unwrap()[0]["id"], "old");
        assert!(catalog_games(&windows_install("v2"), &v3).is_none(), "nothing kept, and the list is at a newer release");
    }

    #[test]
    fn an_install_keeps_its_own_releases_file_when_a_newer_release_is_out() {
        let v2 = release_entry();
        let mut g = crate::library::Installed { id: "x".into(), tag: "v2".into(), ..Default::default() };
        keep(&mut g, &v2);
        assert!(copies_to_keep(&g, &v2).is_none(), "kept once, nothing new the second time");
        // v3 is out: the catalog carries v3's file, and the v2 install still gets v2's own.
        let v3 = serde_json::json!({ "tag": "v3", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["new"] } } });
        let p = find_for(&g, &v3).unwrap();
        assert_eq!(p.origin, Origin::Release);
        assert_eq!(p.start.unwrap().program, ["game"]);
        assert!(copies_to_keep(&g, &v3).is_none(), "the catalog at another release keeps nothing");
    }

    #[test]
    fn our_profile_never_adds_what_decides_easy_setup_to_the_projects_file() {
        let e = serde_json::json!({
            "tag": "v2", "launcher_from": "release",
            "launcher": { "format": 1, "settings": [] },
            "ours": { "tag": "v2", "profile": { "format": 1, "start": { "program": ["ours.exe"] }, "game": { "kind": "iso", "label": "Disc" },
                "inputs": [{ "id": "game", "label": "Game", "role": "game", "formats": [{ "type": "file" }] }], "saves": ["{local}/G"] } },
        });
        let p = find_as_written(Path::new(""), "", &e, crate::assets::os_now()).unwrap();
        assert!(p.start.is_none() && p.game.is_none() && p.inputs.is_empty());
        assert!(!p.easy_setup(), "no Easy Setup credited to the project from our parts");
        assert_eq!(p.ours_parts, ["saves"]);
    }

    #[test]
    fn the_folders_own_file_beats_the_catalog_and_takes_ours_on_top() {
        let d = tmp("own-folder");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"start":{"program":["mine.exe"]}}"#).unwrap();
        let mut e = release_entry();
        e["ours"] = serde_json::json!({ "tag": "v1", "profile": { "format": 1, "saves": ["{local}/Game"] } });
        // Installed v1 with its own file: the folder's, with ours pinned to v1 filling its saves.
        let p = find(&d, "v1", &e, crate::assets::os_now()).unwrap();
        assert_eq!(p.origin, Origin::Folder);
        assert_eq!(p.start.unwrap().program, ["mine.exe"]);
        assert_eq!(p.ours_parts, ["saves"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-prof-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Game.app with Info.plist naming Contents/MacOS/Game, a Mach-O program for this processor.
    #[cfg(target_os = "macos")]
    fn mac_app(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        let contents = dir.join("Game.app/Contents");
        std::fs::create_dir_all(contents.join("MacOS")).unwrap();
        let plist = r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Game</string></dict></plist>"#;
        std::fs::write(contents.join("Info.plist"), plist).unwrap();
        let cpu: u32 = if crate::assets::arch_now() == "arm64" { 0x0100000c } else { 0x01000007 };
        let mut head = vec![0u8; 32];
        head[..4].copy_from_slice(&[0xcf, 0xfa, 0xed, 0xfe]);
        head[4..8].copy_from_slice(&cpu.to_le_bytes());
        head[12..16].copy_from_slice(&2u32.to_le_bytes());
        let exe = contents.join("MacOS/Game");
        std::fs::write(&exe, head).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_app_named_in_start_and_prepare_runs_its_program() {
        let d = tmp("mac-app");
        mac_app(&d);
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Game.app"]},"prepare":{"program":["Game.app"],"args":["--install"]}}"#).unwrap();
        let inner = d.join("Game.app/Contents/MacOS/Game");
        assert_eq!(p.prepare.as_ref().unwrap().program_in(&d), Some(inner.clone()));
        assert_eq!(p.command_for(&d, None, &BTreeMap::new(), false).map(|c| c.0), Some(inner));
    }

    #[test]
    fn a_program_is_a_file_and_a_folder_only_as_a_mac_app() {
        let d = tmp("named-program");
        std::fs::write(d.join("game.exe"), b"MZ").unwrap();
        std::fs::create_dir_all(d.join("Game.app/Contents/MacOS")).unwrap();
        assert_eq!(named_program(d.join("game.exe")), Some(d.join("game.exe")));
        assert_eq!(named_program(d.join("missing.exe")), None);
        // A folder with no Info.plist is no program, on a Mac either.
        assert_eq!(named_program(d.join("Game.app")), None);
    }

    #[test]
    fn the_program_inside_a_named_app_is_the_one_start_names() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["Theme Park World.app"]}}"#).unwrap();
        assert!(p.starts_program(Path::new("/Games/tpw/Theme Park World.app/Contents/MacOS/Theme Park World")));
        assert!(!p.starts_program(Path::new("/Games/tpw/Other.app/Contents/MacOS/Theme Park World")));
    }

    #[test]
    fn an_unpacked_appimage_starts_its_apprun() {
        let d = tmp("apprun");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"start":{"program":["Game-x86_64.AppImage"],"args":["{game}"]},"prepare":{"program":["Game-x86_64.AppImage"],"args":["--prepare"]}}"#).unwrap();
        // The AppImage is still there: nothing changes.
        std::fs::write(d.join("Game-x86_64.AppImage"), b"x").unwrap();
        std::fs::write(d.join("AppRun"), b"#!/bin/sh\n").unwrap();
        let p = find(&d, "", &Value::Null, crate::assets::os_now()).unwrap();
        assert_eq!(p.start.unwrap().program, ["Game-x86_64.AppImage"]);
        // Unpacked at install: the AppImage is gone, so AppRun starts it (and runs its setup step).
        std::fs::remove_file(d.join("Game-x86_64.AppImage")).unwrap();
        let p = find(&d, "", &Value::Null, crate::assets::os_now()).unwrap();
        assert_eq!(p.start.unwrap().program, ["AppRun"]);
        assert_eq!(p.prepare.unwrap().program, ["AppRun"]);
        // No AppRun either: the profile is left as it is.
        std::fs::remove_file(d.join("AppRun")).unwrap();
        assert_eq!(find(&d, "", &Value::Null, crate::assets::os_now()).unwrap().start.unwrap().program, ["Game-x86_64.AppImage"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn one_of_several_unpacked_appimages_starts_from_its_own_folder() {
        let d = tmp("apprun-own");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"start":{"program":["Game-x86_64.AppImage"]}}"#).unwrap();
        std::fs::create_dir_all(d.join("Game-x86_64")).unwrap();
        std::fs::write(d.join("Game-x86_64/AppRun"), b"#!/bin/sh\n").unwrap();
        let p = find(&d, "", &Value::Null, crate::assets::os_now()).unwrap();
        assert_eq!(p.start.unwrap().program, ["Game-x86_64/AppRun"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn groups_advanced_settings_and_sliders_parse() {
        let p: Profile = serde_json::from_str(r#"{"format":1,
            "config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "groups":[{"id":"Advanced","advanced":true}],
            "settings":[
              {"id":"fs","label":"Full screen","group":"Display","choices":[{"label":"Off","set":{"Video/fullscreen":"false"}},{"label":"On","set":{"Video/fullscreen":"true"}}]},
              {"id":"sens","label":"Mouse Sensitivity","group":"Controls","slider":{"key":"Input/mouse_sensitivity","min":0.1,"max":5,"step":0.05,"format":"%.2f"},"defaults":{"Input/mouse_sensitivity":"1.0"}},
              {"id":"vs","label":"V-Sync","advanced":true,"choices":[{"label":"Off","set":{"Video/vsync":"false"}},{"label":"On","set":{"Video/vsync":"true"}}]},
              {"id":"tx","label":"Texture Cache","group":"Advanced","choices":[{"label":"Off","set":{"Video/tc":"0"}},{"label":"On","set":{"Video/tc":"1"}}]},
              {"id":"fov","label":"Field of View","in":"args","args":["--fov","{value}"],"slider":{"min":60,"max":120,"step":5,"format":"%d"}}
            ]}"#).unwrap();
        assert_eq!(p.settings.len(), 5);
        let adv: Vec<bool> = p.settings.iter().map(|s| p.is_advanced(s)).collect();
        assert_eq!(adv, vec![false, false, true, true, false]);
        assert_eq!(p.settings[1].group, "Controls");
        assert!(p.settings[1].choices.is_empty() && p.settings[1].slider.is_some());
        // A command-line slider: nothing until the player moves it, then its number in {value}.
        let mut p = p;
        assert!(p.setting_args(Path::new("/x"), Path::new("/x/game"), &BTreeMap::new()).is_empty());
        p.change_slider(Path::new("/x"), "fov", 93.0).unwrap();
        assert_eq!(p.setting_args(Path::new("/x"), Path::new("/x/game"), &BTreeMap::new()), vec!["--fov", "95"]);
    }

    fn saved(p: &Profile, change: impl FnOnce(&mut Profile) -> Result<(), String>) {
        let mut p = p.clone();
        change(&mut p).unwrap();
        p.write_changes().unwrap();
    }

    fn keys_saved(p: &Profile, d: &Path, action: &str, keys: &[&str]) {
        let keys: Vec<String> = keys.iter().map(|k| k.to_string()).collect();
        saved(p, |p| p.change_keys(d, "keys", action, &keys, None));
    }

    #[test]
    fn a_slider_leaves_the_games_own_value_alone_until_moved() {
        let d = tmp("slider");
        let f = d.join("config.toml");
        let text = "[Input]\nmouse_sensitivity = 1.37\ninvert = false\n";
        std::fs::write(&f, text).unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "settings":[{"id":"sens","label":"Mouse Sensitivity","slider":{"key":"Input/mouse_sensitivity","min":0.1,"max":5,"step":0.05,"format":"%.2f"},"defaults":{"Input/mouse_sensitivity":"1.0"}}]}"#).unwrap();
        // Off its step, set from the game's own menu: shown as it is, and reading it writes nothing.
        assert_eq!(p.slider_now(&p.settings[0], &d).as_deref(), Some("1.37"));
        let _ = p.current(&d, &BTreeMap::new());
        let _ = p.kept(&d);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), text);
        // Moved: on a step, written with its format, the rest of the file as it was.
        saved(&p, |p| p.change_slider(&d, "sens", 2.4987));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[Input]\nmouse_sensitivity = 2.50\ninvert = false\n");
        assert_eq!(p.slider_now(&p.settings[0], &d).as_deref(), Some("2.50"));
        // A quoted value stays quoted; past the end goes to the end.
        std::fs::write(&f, "[Input]\nmouse_sensitivity = \"1.0\"\n").unwrap();
        saved(&p, |p| p.change_slider(&d, "sens", 9.0));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[Input]\nmouse_sensitivity = \"5.00\"\n");
        // Not in the file yet: the game's default shows.
        std::fs::write(&f, "[Input]\ninvert = false\n").unwrap();
        assert_eq!(p.slider_now(&p.settings[0], &d).as_deref(), Some("1.00"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// What a slider shows for `raw` in a real settings file, which reading must leave as it was.
    fn slider_shows(file_format: &str, raw: &str, mut slider: Value) -> String {
        // Its own folder: these tests run side by side.
        let d = tmp(&format!("slider-shows-{:?}", std::thread::current().id()));
        let f = d.join("settings");
        let text = match file_format {
            "json" => format!("{{\"v\": {raw}}}"),
            "ini" => format!("[s]\nv={raw}\n"),
            _ => format!("[s]\nv = {raw}\n"),
        };
        std::fs::write(&f, &text).unwrap();
        slider["key"] = serde_json::json!(if file_format == "json" { "v" } else { "s/v" });
        let p: Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "config": [{ "id": "main", "format": file_format, "file": [{ "path": "{install}/settings" }] }],
            "settings": [{ "id": "v", "label": "V", "slider": slider }]
        }))
        .unwrap();
        let shown = p.slider_now(&p.settings[0], &d).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), text);
        let _ = std::fs::remove_dir_all(&d);
        shown
    }

    fn unit() -> Value {
        serde_json::json!({ "min": 0, "max": 1, "step": 0.1 })
    }

    #[test]
    fn a_slider_shows_a_32_bit_number_without_its_false_digits() {
        for file in ["json", "toml", "ini"] {
            assert_eq!(slider_shows(file, "0.800000011920929", unit()), "0.8", "{file}");
        }
    }

    #[test]
    fn a_slider_writes_the_shown_number_in_its_format() {
        let two = serde_json::json!({ "min": 0, "max": 1, "step": 0.1, "format": "%.2f" });
        for file in ["json", "toml", "ini"] {
            assert_eq!(slider_shows(file, "0.800000011920929", two.clone()), "0.80", "{file}");
        }
    }

    #[test]
    fn a_slider_does_not_round_a_number_its_format_would_change() {
        let one = serde_json::json!({ "min": 0, "max": 5, "step": 0.1, "format": "%.1f" });
        for file in ["json", "toml", "ini"] {
            assert_eq!(slider_shows(file, "1.3700000047683716", one.clone()), "1.37", "{file}");
            assert_eq!(slider_shows(file, "1.37", one.clone()), "1.37", "{file}");
        }
    }

    #[test]
    fn a_slider_keeps_the_digits_of_a_64_bit_number() {
        assert_eq!(slider_shows("toml", "1.2345678901234", unit()), "1.2345678901234");
    }

    #[test]
    fn a_slider_shows_a_quoted_number_the_same_way() {
        for file in ["json", "toml", "ini"] {
            assert_eq!(slider_shows(file, "\"0.800000011920929\"", unit()), "0.8", "{file}");
        }
    }

    #[test]
    fn a_slider_shows_a_negative_number_and_zero() {
        let both = serde_json::json!({ "min": -1, "max": 1, "step": 0.1 });
        assert_eq!(slider_shows("toml", "-0.800000011920929", both.clone()), "-0.8");
        assert_eq!(slider_shows("ini", "0.0", both.clone()), "0");
        assert_eq!(slider_shows("json", "0", both), "0");
    }

    #[test]
    fn a_whole_number_slider_gets_no_decimals() {
        let whole = serde_json::json!({ "min": 0, "max": 100, "step": 1 });
        for file in ["json", "toml", "ini"] {
            assert_eq!(slider_shows(file, "50", whole.clone()), "50", "{file}");
            assert_eq!(slider_shows(file, "50.0", whole.clone()), "50", "{file}");
        }
    }

    #[test]
    fn a_slider_with_a_very_small_step_keeps_its_digits() {
        let fine = serde_json::json!({ "min": 0, "max": 0.01, "step": 0.001 });
        assert_eq!(slider_shows("json", "0.0010000000474974513", fine.clone()), "0.001");
        assert_eq!(slider_shows("toml", "0.003000000026077032", fine), "0.003");
    }

    #[test]
    fn a_slider_shows_text_that_is_not_a_number_as_it_is() {
        for file in ["toml", "ini"] {
            assert_eq!(slider_shows(file, "auto", unit()), "auto", "{file}");
        }
    }

    #[test]
    fn a_value_that_is_no_choice_shows_without_false_digits() {
        let d = tmp("own-digits");
        let f = d.join("config.toml");
        let text = "[Display]\nscale = 1.3700000047683716\n";
        std::fs::write(&f, text).unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "settings":[{"id":"scale","label":"Scale","choices":[{"label":"1x","set":{"Display/scale":"1"}},{"label":"2x","set":{"Display/scale":"2"}}]}]}"#).unwrap();
        assert_eq!(p.own_value(&p.settings[0], &d).as_deref(), Some("1.37"));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), text);
        let _ = std::fs::remove_dir_all(&d);
    }

    const KEYS: &str = r#"{"format":1,"config":[{"id":"main","format":"ini","file":[{"path":"{install}/input.ini"}]}],
        "settings":[{"id":"keys","label":"Keyboard & Mouse","group":"Controls","bindings":{"separator":"|","max":2,"actions":[
            {"label":"Cross","key":"key.cross"},{"label":"L2","key":"key.l2"},{"label":"Options","key":"key.options"},{"label":"Left Stick Up","key":"key.ls_up"}]},
            "defaults":{"key.cross":"Space","key.l2":"Mouse Right","key.options":"Escape|Return","key.ls_up":"W"}}]}"#;

    #[test]
    fn key_bindings_read_and_write_only_what_changed() {
        let d = tmp("bindings");
        let f = d.join("input.ini");
        let text = "[Keys]\nkey.cross=Space\nkey.l2=Mouse Right\nkey.options=Escape|Return\nkey.ls_up=W\n";
        std::fs::write(&f, text).unwrap();
        let p: Profile = serde_json::from_str(KEYS).unwrap();
        let st = &p.settings[0];
        // Two keys on one action: two chips, in their order.
        assert_eq!(p.bindings_now(st, &d)[2], vec!["Escape".to_string(), "Return".to_string()]);
        assert!(!p.bindings_changed(st, &d));
        // Reading writes nothing, and the same keys set again write nothing either.
        let _ = p.current(&d, &BTreeMap::new());
        keys_saved(&p, &d, "key.options", &["Escape", "Return"]);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), text);
        // Mouse 4 in place of Return: only that line changes.
        keys_saved(&p, &d, "key.options", &["Escape", "Mouse 4"]);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[Keys]\nkey.cross=Space\nkey.l2=Mouse Right\nkey.options=Escape|Mouse 4\nkey.ls_up=W\n");
        assert!(p.bindings_changed(&p.settings[0], &d));
        // One cleared: the rest is written.
        keys_saved(&p, &d, "key.options", &["Mouse 4"]);
        assert!(std::fs::read_to_string(&f).unwrap().contains("key.options=Mouse 4\n"));
        // No more than "max" keys.
        keys_saved(&p, &d, "key.cross", &["Space", "E", "F"]);
        assert_eq!(p.bindings_now(st, &d)[0], vec!["Space", "E"]);
        // Reset to Default: back to the game's own keys.
        for (action, keys) in p.keys_to_reset(&d, "keys").unwrap() {
            saved(&p, |p| p.change_keys(&d, "keys", &action, &keys, None));
        }
        assert_eq!(std::fs::read_to_string(&f).unwrap(), text);
        // An update keeps them.
        assert!(p.kept(&d).iter().any(|(_, k, v)| k == "key.options" && v == "Escape|Return"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn key_names_follow_the_file() {
        let b = Bindings { separator: "|".into(), max: 2, actions: vec![], names: BTreeMap::new() };
        // The file says Enter: Enter it is.
        assert_eq!(b.file_name("Return", &["Enter".into(), "W".into()]), "Enter");
        assert_eq!(b.file_name("Mouse 4", &["Space".into()]), "Mouse 4");
        assert_eq!(b.file_name("space", &["SPACE".into()]), "SPACE");
        // The profile's own name wins.
        let mut names = BTreeMap::new();
        names.insert("Enter".to_string(), "Return".to_string());
        names.insert("Mouse 4".to_string(), "MB4".to_string());
        let b = Bindings { names, ..b };
        assert_eq!(b.file_name("Return", &["Enter".into()]), "Return");
        assert_eq!(b.file_name("Mouse 4", &[]), "MB4");
        assert_eq!(b.split("\"Escape | Return\""), vec!["Escape", "Return"]);
        assert!(b.split("").is_empty());
    }

    #[test]
    fn key_bindings_keep_quotes_in_toml_and_json() {
        let d = tmp("bindings-q");
        let f = d.join("input.toml");
        std::fs::write(&f, "[keys]\ncross = \"Space\"\n").unwrap();
        let p: Profile = serde_json::from_str(&KEYS.replace("\"ini\"", "\"toml\"").replace("input.ini", "input.toml").replace("\"key.cross\"}", "\"keys/cross\"}")).unwrap();
        keys_saved(&p, &d, "keys/cross", &["Space", "Return"]);
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[keys]\ncross = \"Space|Return\"\n");
        let j = d.join("input.json");
        std::fs::write(&j, "{\"keys\": {\"cross\": \"1\"}}").unwrap();
        let p: Profile = serde_json::from_str(&KEYS.replace("\"ini\"", "\"json\"").replace("input.ini", "input.json").replace("\"key.cross\"}", "\"keys/cross\"}")).unwrap();
        assert_eq!(p.bindings_now(&p.settings[0], &d)[0], vec!["1"]);
        keys_saved(&p, &d, "keys/cross", &["1", "2"]);
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&j).unwrap()).unwrap();
        assert_eq!(v["keys"]["cross"], "1|2");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_profile_without_bindings_is_read_as_before() {
        let d = tmp("nobind");
        std::fs::write(d.join("config.toml"), "[Display]\nfullscreen = true\n").unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "settings":[{"id":"fs","label":"Display","choices":[{"label":"Window","set":{"Display/fullscreen":"false"}},{"label":"Full Screen","set":{"Display/fullscreen":"true"}}]}]}"#).unwrap();
        assert!(p.settings[0].bindings.is_none());
        assert_eq!(p.current(&d, &BTreeMap::new())[0].0, 1);
        assert!(p.bindings_now(&p.settings[0], &d).is_empty());
        assert_eq!(p.own_value(&p.settings[0], &d), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn settings_changed_in_the_game_show_when_read_again() {
        let d = tmp("reread");
        let f = d.join("config.toml");
        std::fs::write(&f, "[Display]\nscale = 1\n").unwrap();
        let p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "settings":[{"id":"scale","label":"Scale","choices":[{"label":"1x","set":{"Display/scale":"1"}},{"label":"2x","set":{"Display/scale":"2"}}]}]}"#).unwrap();
        assert_eq!(p.current(&d, &BTreeMap::new())[0].0, 0);
        // The game changed it in its own menu while it ran.
        std::fs::write(&f, "[Display]\nscale = 2\n").unwrap();
        assert_eq!(p.current(&d, &BTreeMap::new())[0].0, 1);
        // A value that isn't one of the choices: shown as it is, never rewritten.
        std::fs::write(&f, "[Display]\nscale = 1.5\n").unwrap();
        assert_eq!(p.own_value(&p.settings[0], &d).as_deref(), Some("1.5"));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "[Display]\nscale = 1.5\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn match_my_screen_is_offered_in_the_settings_format() {
        let d = tmp("screen");
        let f = d.join("config.toml");
        std::fs::write(&f, "[Video]\nwidth = 1280\nheight = 720\nres = \"1280x720\"\naspect = 1.777\nmode = \"stretch\"\nshape = \"16:9\"\n").unwrap();
        let mut p: Profile = serde_json::from_str(r#"{"format":1,"config":[{"id":"main","format":"toml","file":[{"path":"{install}/config.toml"}]}],
            "settings":[
              {"id":"size","label":"Resolution","choices":[{"label":"720p","set":{"Video/width":"1280","Video/height":"720"}},{"label":"1080p","set":{"Video/width":"1920","Video/height":"1080"}}]},
              {"id":"res","label":"Resolution","choices":[{"label":"720p","set":{"Video/res":"\"1280x720\""}},{"label":"1080p","set":{"Video/res":"\"1920x1080\""}}]},
              {"id":"aspect","label":"Aspect ratio","choices":[{"label":"16:9","set":{"Video/aspect":"1.777"}},{"label":"4:3","set":{"Video/aspect":"1.333"}}]},
              {"id":"mode","label":"Widescreen","choices":[{"label":"Stretch","set":{"Video/mode":"stretch"}},{"label":"Hor+","set":{"Video/mode":"hor+"}}]},
              {"id":"shape","label":"Screen","choices":[{"label":"16:9","set":{"Video/shape":"\"16:9\""}},{"label":"4:3","set":{"Video/shape":"\"4:3\""}}]},
              {"id":"scale","label":"UI scale","choices":[{"label":"Small","set":{"Video/scale":"1.25"}},{"label":"Big","set":{"Video/scale":"1.5"}}]}
            ]}"#).unwrap();
        p.add_screen_choices(Some((3440, 1440)));
        let last = |i: usize| p.settings[i].choices.last().unwrap().clone();
        assert_eq!(last(0).label, "Match my screen \u{b7} 3440\u{d7}1440");
        assert_eq!(last(0).set, BTreeMap::from([("Video/width".to_string(), "3440".to_string()), ("Video/height".to_string(), "1440".to_string())]));
        assert_eq!(last(1).set["Video/res"], "\"3440x1440\"");
        assert_eq!(last(2).set["Video/aspect"], "2.389");
        assert_eq!(p.settings[2].screen.as_deref(), Some("21:9"));
        assert_eq!(last(4).set["Video/shape"], "\"21:9\"");
        // Named choices, and numbers that aren't a shape: nothing added.
        assert_eq!(p.settings[3].choices.len(), 2);
        assert_eq!(p.settings[5].choices.len(), 2);
        // Picked: written in the same format; on another monitor, written again before Play.
        p.pick(&d, "res", 2).unwrap();
        p.pick(&d, "aspect", 2).unwrap();
        let text = std::fs::read_to_string(&f).unwrap();
        assert!(text.contains("res = \"3440x1440\""), "{text}");
        assert_eq!(p.current(&d, &BTreeMap::new())[1].0, 2);
        let mut q: Profile = p.clone();
        q.settings.iter_mut().for_each(|s| { if s.screen.is_some() { s.choices.pop(); s.screen = None; } });
        q.add_screen_choices(Some((5120, 1440)));
        assert_eq!(q.follow_screen(&d, &["res".to_string(), "aspect".to_string()]), vec!["res".to_string(), "aspect".to_string()]);
        let text = std::fs::read_to_string(&f).unwrap();
        assert!(text.contains("res = \"5120x1440\"") && text.contains("aspect = 3.556"), "{text}");
        // Nothing changed: nothing written.
        assert!(q.follow_screen(&d, &["res".to_string()]).is_empty());
        assert_eq!(shape_name(1920, 1200), "16:10");
        assert_eq!(shape_name(2560, 1080), "21:9");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_ps4_folder_with_another_title_id_is_refused() {
        let d = tmp("ps4-wrong-id");
        let game = d.join("CUSA00035");
        crate::roms::tests::ps4_folder(&game, "The Order: 1886", "CUSA00035");
        let check = Check { file: "eboot.bin".into(), ids: vec!["CUSA00242".into()], ..Default::default() };
        let need = GameCopy { kind: "folder".into(), check, ..Default::default() };
        assert!(check_copy(&need, &game).unwrap_err().contains("CUSA00035"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_uppercase_xex_does_not_hide_the_wrong_title_id() {
        let d = tmp("x360-uppercase-wrong-id");
        std::fs::write(d.join("DEFAULT.XEX"), crate::roms::tests::xex_disc_of(0x4D53_07FA, 1, 1)).unwrap();
        let check = Check { file: "default.xex".into(), ids: vec!["4D5307E6".into()], ..Default::default() };
        let need = GameCopy { kind: "folder".into(), check, ..Default::default() };
        assert!(check_copy(&need, &d).unwrap_err().contains("4D5307FA"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// An input for an Xbox 360 game checked by its title ID, of the given role.
    fn x360_input(role: &str) -> crate::inputs::Input {
        serde_json::from_value(serde_json::json!({ "id": "i", "label": "Game", "role": role, "formats": [{ "type": "file" }], "check": { "ids": ["4D5307E6"] } })).unwrap()
    }

    #[test]
    fn a_title_update_picked_as_the_game_is_refused() {
        let d = tmp("x360-tu-as-game");
        let tu = d.join("TU_1C422BA_0000104000000.00000000000G1");
        std::fs::write(&tu, crate::roms::tests::stfs(0x000B_0000, "SkyRacer", "")).unwrap();
        assert!(check_copy(&x360_input("game").as_copy(), &tu).unwrap_err().contains("title update"));
        // An input for the title update itself still takes it.
        assert!(check_copy(&x360_input("other").as_copy(), &tu).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn dlc_picked_as_the_game_is_refused() {
        let d = tmp("x360-dlc-as-game");
        let dlc = d.join("0123456789ABCDEF");
        std::fs::write(&dlc, crate::roms::tests::stfs(0x0000_0002, "SkyRacer", "Track Pack")).unwrap();
        assert!(check_copy(&x360_input("game").as_copy(), &dlc).unwrap_err().contains("DLC"));
        assert!(check_copy(&x360_input("dlc").as_copy(), &dlc).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_arcade_game_package_picked_as_the_game_is_taken() {
        let d = tmp("x360-xbla-as-game");
        let game = d.join("FEDCBA9876543210");
        std::fs::write(&game, crate::roms::tests::stfs(0x000D_0000, "SkyRacer", "SkyRacer")).unwrap();
        assert!(check_copy(&x360_input("game").as_copy(), &game).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_ps4_folder_with_a_listed_title_id_is_taken() {
        let d = tmp("ps4-listed-id");
        let game = d.join("CUSA00242");
        crate::roms::tests::ps4_folder(&game, "Diablo III", "CUSA00242");
        let check = Check { file: "eboot.bin".into(), ids: vec!["CUSA00243".into(), "CUSA00242".into()], ..Default::default() };
        let need = GameCopy { kind: "folder".into(), check, ..Default::default() };
        assert!(check_copy(&need, &game).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_folder_with_no_game_in_it_is_refused() {
        let d = tmp("nogamefolder");
        let need = GameCopy { kind: "folder".into(), ..Default::default() };
        let empty = d.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert!(check_copy(&need, &empty).unwrap_err().contains("empty"));
        // The launcher's screenshots: pictures only.
        let shots = d.join("Pictures/RecompLauncher/Some Game");
        std::fs::create_dir_all(&shots).unwrap();
        std::fs::write(shots.join("shot 1.png"), b"png").unwrap();
        std::fs::write(d.join("Pictures/RecompLauncher/desktop.ini"), b"[x]").unwrap();
        assert!(check_copy(&need, &d.join("Pictures/RecompLauncher")).unwrap_err().contains("pictures"));
        let game = d.join("game");
        std::fs::create_dir_all(game.join("us")).unwrap();
        std::fs::write(game.join("default.xex"), b"XEX2").unwrap();
        assert!(check_copy(&need, &game).is_ok());
        // Deeper than it looks: let through.
        std::fs::create_dir_all(d.join("deep/a/b/c/d/e")).unwrap();
        assert!(check_copy(&need, &d.join("deep")).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn copies_that_cant_be_the_game_are_refused() {
        let d = tmp("notgame");
        let jpg = d.join("cover.jpg");
        std::fs::write(&jpg, b"\xff\xd8\xff\xe0 not a rom").unwrap();
        let n64 = GameCopy { kind: "iso".into(), name: "game.z64".into(), ..Default::default() };
        assert!(check_copy(&n64, &jpg).is_err());
        let bin = d.join("game.bin");
        std::fs::write(&bin, vec![0u8; 4096]).unwrap();
        assert!(check_copy(&n64, &bin).unwrap_err().contains("N64"));
        let disc = GameCopy { kind: "iso".into(), label: "Your disc image (.iso)".into(), ..Default::default() };
        let nkit = d.join("Game.nkit.iso");
        std::fs::write(&nkit, vec![0u8; 4096]).unwrap();
        assert!(check_copy(&disc, &nkit).unwrap_err().contains("nkit"));
        let mut b = vec![0u8; 0x400];
        b[0x200..0x204].copy_from_slice(b"NKIT");
        let hidden = d.join("Game.iso");
        std::fs::write(&hidden, &b).unwrap();
        assert!(check_copy(&disc, &hidden).is_err());
        std::fs::write(&hidden, vec![0u8; 0x400]).unwrap();
        assert!(check_copy(&disc, &hidden).is_ok());
        // A SNES ROM of an odd size is said, not refused.
        let sfc = d.join("game.smc");
        std::fs::write(&sfc, vec![0u8; 541_184]).unwrap();
        assert!(odd_snes_size(&sfc));
        std::fs::write(&sfc, vec![0u8; 524_288 + 512]).unwrap();
        assert!(!odd_snes_size(&sfc));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn numbers_are_written_printf_style() {
        assert_eq!(printf("%.2f", 2.5), "2.50");
        assert_eq!(printf("%d", 94.6), "95");
        assert_eq!(printf("%g", 0.30000000000000004), "0.3");
        assert_eq!(printf("%g", 1.0), "1");
        assert_eq!(printf("%g", 1500000.0), "1.5e+06");
        assert_eq!(printf("%.1fx", 1.25), "1.2x");
        let sl = Slider { key: "k".into(), min: 0.1, max: 5.0, step: 0.05, ..Default::default() };
        assert_eq!(sl.text(sl.snap(0.1 + 0.2)), "0.3");
        assert_eq!(sl.text(sl.snap(-3.0)), "0.1");
    }

    /// A project's file whose one input is the player's copy, as `input` describes it (id and
    /// label filled in).
    fn with_copy(input: Value) -> Profile {
        let mut input = input;
        input["id"] = "game".into();
        input["label"] = "Your copy".into();
        serde_json::from_value(serde_json::json!({ "format": 1, "start": { "program": ["game.exe"] }, "inputs": [input] })).unwrap()
    }

    #[test]
    fn a_cue_picked_for_a_named_bin_places_its_track() {
        let d = tmp("cuebin");
        let disc = d.join("disc");
        std::fs::create_dir_all(&disc).unwrap();
        std::fs::write(disc.join("CTR (USA).bin"), vec![7u8; 4096]).unwrap();
        std::fs::write(disc.join("CTR (USA).cue"), "FILE \"CTR (USA).bin\" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n").unwrap();
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": "assets", "name": "ctr-u.bin" }));
        p.place(&install, Some(&disc.join("CTR (USA).cue"))).unwrap();
        assert_eq!(std::fs::metadata(install.join("assets/ctr-u.bin")).unwrap().len(), 4096);
        assert!(!install.join("assets/CTR (USA).cue").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn empty_folders_from_the_release_get_filled() {
        let d = tmp("emptyfold");
        let copy = d.join("dump");
        std::fs::create_dir_all(copy.join("exefs")).unwrap();
        std::fs::create_dir_all(copy.join("romfs")).unwrap();
        std::fs::write(copy.join("exefs/main"), b"x").unwrap();
        std::fs::write(copy.join("romfs/data.arc"), b"x").unwrap();
        let install = d.join("game");
        std::fs::create_dir_all(install.join("targets/exefs")).unwrap();
        std::fs::create_dir_all(install.join("targets/romfs")).unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "folder" }], "into": "targets", "contains": ["exefs", "romfs"] }));
        assert!(p.already_in_place(&install).is_none());
        assert_eq!(p.missing_after_place(&install).len(), 2);
        p.place(&install, Some(&copy)).unwrap();
        assert!(install.join("targets/exefs/main").is_file() && install.join("targets/romfs/data.arc").is_file());
        assert!(p.missing_after_place(&install).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_setup_step_named_for_a_plain_appimage_finds_the_releases_one() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("rl-prepare-twin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let image = d.join("Hopper-nightly-4-abc123-x86_64.AppImage");
        std::fs::write(&image, b"\x7fELF").unwrap();
        std::fs::set_permissions(&image, std::fs::Permissions::from_mode(0o755)).unwrap();
        let pr: Prepare = serde_json::from_value(serde_json::json!({"program": ["Hopper.AppImage", "HopperBuilder.exe"], "args": ["--prepare"]})).unwrap();
        assert_eq!(pr.program_in(&d), Some(image.clone()));
        // A program by its exact name is still the one taken.
        std::fs::write(d.join("Hopper.AppImage"), b"x").unwrap();
        assert_eq!(pr.program_in(&d), Some(d.join("Hopper.AppImage")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_copy_goes_where_the_game_reads_it() {
        // Into a folder: the copy's files go there as links.
        let d = tmp("place");
        let copy = d.join("my copy");
        std::fs::create_dir_all(copy.join("Media")).unwrap();
        std::fs::write(copy.join("default.xbe"), b"x").unwrap();
        let install = d.join("game");
        std::fs::create_dir_all(install.join("assets")).unwrap();
        std::fs::write(install.join("assets/README.txt"), b"put files here").unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "folder" }, { "type": "file" }], "into": "assets", "extract": "xdvdfs", "check": { "xdvdfs": "default.xbe" }, "contains": ["default.xbe", "Media"] }));
        assert_eq!(p.main_copy().unwrap().kind, "iso_or_folder");
        p.place(&install, Some(&copy)).unwrap();
        assert!(install.join("assets/default.xbe").is_file());
        assert!(install.join("assets/Media").is_dir());
        p.place(&install, Some(&copy)).unwrap();
        // A ROM goes in under the name the game reads.
        let rom = d.join("Shadows (USA).z64");
        std::fs::write(&rom, b"rom").unwrap();
        with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": ".", "name": "sote.us.v1.2.z64" })).place(&install, Some(&rom)).unwrap();
        assert_eq!(std::fs::read(install.join("sote.us.v1.2.z64")).unwrap(), b"rom");
    }

    #[test]
    fn built_in_profiles_load() {
        let f = find(Path::new("/nope"), "", &as_release(FIFA), "windows").unwrap();
        assert!(f.settings.iter().any(|s| s.id == "resolution"));
        let s = find(Path::new("/nope"), "", &as_release(STREETBALL), crate::assets::os_now()).unwrap();
        assert_eq!(s.main_copy().unwrap().check.iso9660, "SLUS_206.51");
    }

    #[test]
    fn the_achievements_example_starts_and_its_lists_have_no_mistakes() {
        let p = find(Path::new("/nope"), "", &as_release(ACHIEVEMENTS), "windows").unwrap();
        assert!(crate::inputs::validate(&p).is_ok());
        let file: Value = serde_json::from_str(ACHIEVEMENTS).unwrap();
        assert!(crate::ach_section::KEYS.iter().all(|key| file.get(key).is_some()));
        assert_eq!(crate::ach_section::check(&file, ""), crate::ach_section::Checked::default());
    }

    #[test]
    fn sections_and_top_level_keys() {
        let d = tmp("sections");
        let p = d.join("config.ini");
        std::fs::write(&p, "[General]\nAutosave = 0\n\n[Graphics]\n# Fullscreen mode\nFullscreen = 0\n\n[KeyMap]\nFullscreen = Alt+Return\n").unwrap();
        let mut f = File::open(p.clone(), "ini");
        assert_eq!(f.get("Graphics/Fullscreen").as_deref(), Some("0"));
        assert_eq!(f.get("KeyMap/Fullscreen").as_deref(), Some("Alt+Return"));
        assert_eq!(f.get("graphics/Fullscreen").as_deref(), Some("0"));
        f.set("Graphics/Fullscreen", "1");
        f.set("Graphics/WindowScale", "2");
        f.set("Sound/EnableAudio", "1");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "[General]\nAutosave = 0\n\n[Graphics]\n# Fullscreen mode\nFullscreen = 1\nWindowScale = 2\n\n[KeyMap]\nFullscreen = Alt+Return\n\n[Sound]\nEnableAudio = 1\n");
        // A key that's written out but commented is switched on where it is.
        let v = d.join("vh.ini");
        std::fs::write(&v, "[video]\n; Window scale\n;VH_SCALE=2\n\n[audio]\n").unwrap();
        let mut f = File::open(v.clone(), "ini");
        assert_eq!(f.get("video/VH_SCALE"), None);
        f.set("video/VH_SCALE", "4");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&v).unwrap(), "[video]\n; Window scale\nVH_SCALE=4\n\n[audio]\n");
        // A file written `key=value` gets new keys the same way.
        let n = d.join("tight.ini");
        std::fs::write(&n, "resScale=1\n").unwrap();
        let mut f = File::open(n.clone(), "ini");
        f.set("aniso", "4");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&n).unwrap(), "resScale=1\naniso=4\n");
        // JSON: keys inside objects too.
        let j = d.join("s.json");
        std::fs::write(&j, r#"{"CVars":{"gRes":1,"x":true},"top":2}"#).unwrap();
        let mut f = File::open(j.clone(), "json");
        assert_eq!(f.get("CVars/gRes").as_deref(), Some("1"));
        f.set("CVars/gRes", "2");
        f.set("Window/Fullscreen", "true");
        f.save().unwrap();
        let back: Value = serde_json::from_str(&std::fs::read_to_string(&j).unwrap()).unwrap();
        assert_eq!((back["CVars"]["gRes"].as_i64(), back["CVars"]["x"].as_bool(), back["Window"]["Fullscreen"].as_bool(), back["top"].as_i64()), (Some(2), Some(true), Some(true), Some(2)));
        // A new top-level TOML key goes before the first table, not into it.
        let t = d.join("game.toml");
        std::fs::write(&t, "fullscreen = true\n\n[video]\nvsync = true\n").unwrap();
        let mut f = File::open(t.clone(), "toml");
        f.set("frame_rate", "\"60\"");
        f.set("video/vsync", "false");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&t).unwrap(), "fullscreen = true\nframe_rate = \"60\"\n\n[video]\nvsync = false\n");
    }

    #[test]
    fn new_keys_follow_the_file_or_the_format() {
        let d = tmp("eqstyle");
        let write = |name: &str, format: &str, before: Option<&str>, set: &[(&str, &str)]| {
            let p = d.join(name);
            if let Some(b) = before {
                std::fs::write(&p, b).unwrap();
            }
            let mut f = File::open(p.clone(), format);
            for (k, v) in set {
                f.set(k, v);
            }
            f.save().unwrap();
            std::fs::read_to_string(&p).unwrap()
        };
        // A new INI file: no spaces, some games' readers don't trim them.
        assert_eq!(write("new.ini", "ini", None, &[("Width", "1920"), ("Video/VSync", "1")]), "Width=1920\n\n[Video]\nVSync=1\n");
        // Only comments and a section: still nothing to copy.
        assert_eq!(write("empty.ini", "ini", Some("; settings\n[Video]\n"), &[("Video/VSync", "1")]), "; settings\n[Video]\nVSync=1\n");
        // An INI written `key = value` keeps its style for new keys.
        assert_eq!(write("spaced.ini", "ini", Some("[Video]\nWidth = 1280\n"), &[("Video/Height", "720")]), "[Video]\nWidth = 1280\nHeight = 720\n");
        // A new TOML file: its usual `key = value`.
        assert_eq!(write("new.toml", "toml", None, &[("fullscreen", "true"), ("video/vsync", "false")]), "fullscreen = true\n\n[video]\nvsync = false\n");
    }

    #[test]
    fn settings_change_their_file_and_come_back_after_an_update() {
        let p: Profile = serde_json::from_str(r#"{"format":1,
            "config":[{"id":"main","format":"toml","file":[{"path":"{install}/game.toml"}]}],
            "settings":[
              {"id":"fs","label":"Full screen","in":"main","choices":[{"label":"Off","set":{"fullscreen":"false"}},{"label":"On","set":{"fullscreen":"true"}}],"defaults":{"fullscreen":"false"}},
              {"id":"w","label":"Window","in":"args","choices":[{"label":"Game's choice","args":[]},{"label":"Windowed","args":["--windowed"]}]}
            ]}"#).unwrap();
        let d = tmp("settings-file");
        std::fs::write(d.join("game.toml"), "fullscreen = false\nlog = 1\n").unwrap();
        p.pick(&d, "fs", 1).unwrap();
        assert_eq!(std::fs::read_to_string(d.join("game.toml")).unwrap(), "fullscreen = true\nlog = 1\n");
        assert!(same("1.0", "1") && same("\"4x MSAA\"", "\"4x msaa\"") && !same("2", "1"));
        let mut picks = BTreeMap::new();
        picks.insert("w".to_string(), 1usize);
        assert_eq!(p.setting_args(&d, &d.join("game"), &picks), vec!["--windowed"]);
        // An update's file comes with its defaults; the pick goes back in.
        let kept = p.kept(&d);
        std::fs::write(d.join("game.toml"), "fullscreen = false\nlog = 1\nnew = 2\n").unwrap();
        p.restore(&d, &kept);
        assert_eq!(std::fs::read_to_string(d.join("game.toml")).unwrap(), "fullscreen = true\nlog = 1\nnew = 2\n");
    }

    #[test]
    fn rom_region_and_disc_checks() {
        let d = tmp("region");
        let rom = d.join("ge.z64");
        let mut h = vec![0u8; 64];
        h[..4].copy_from_slice(&[0x80, 0x37, 0x12, 0x40]);
        h[0x3E] = b'P';
        std::fs::write(&rom, &h).unwrap();
        let g = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": "data", "name": "ge007.ntsc-final.z64", "check": { "n64_region": "E" } })).main_copy().unwrap();
        assert_eq!(check_copy(&g, &rom).unwrap_err(), "That ROM isn't the USA version, which this recomp needs.");
        // The same ROM byte-swapped (.v64), from the USA.
        let mut v = h.clone();
        for c in v.chunks_mut(2) {
            c.swap(0, 1);
        }
        v[0x3F] = b'E';
        std::fs::write(&rom, &v).unwrap();
        assert!(check_copy(&g, &rom).is_ok());
        // An Xbox 360 disc image read as it is: one with no Xbox file system is turned down.
        let g = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": ".", "check": { "xdvdfs": "default.xex" } })).main_copy().unwrap();
        let iso = d.join("bad.iso");
        std::fs::write(&iso, vec![0u8; 100_000]).unwrap();
        assert!(check_copy(&g, &iso).unwrap_err().starts_with("That disc image can't be read"));
    }

    #[test]
    fn cue_brings_its_tracks() {
        let d = tmp("cue");
        std::fs::write(d.join("TS (USA).cue"), "FILE \"TS (USA).bin\" BINARY\n  TRACK 01 MODE2/2352\nFILE \"../evil.bin\" BINARY\n").unwrap();
        std::fs::write(d.join("TS (USA).bin"), b"disc").unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": "." }));
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        p.place(&install, Some(&d.join("TS (USA).cue"))).unwrap();
        assert!(install.join("TS (USA).cue").is_file() && install.join("TS (USA).bin").is_file());
    }

    #[test]
    fn gdi_brings_its_tracks() {
        let d = tmp("gdi-place");
        std::fs::write(d.join("game.gdi"), "2\n1 0 4 2352 track01.bin 0\n2 600 0 2352 track02.raw 0\n").unwrap();
        std::fs::write(d.join("track01.bin"), b"data").unwrap();
        std::fs::write(d.join("track02.raw"), b"music").unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": "." }));
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        p.place(&install, Some(&d.join("game.gdi"))).unwrap();
        assert!(install.join("track01.bin").is_file() && install.join("track02.raw").is_file());
    }

    #[test]
    fn a_track_in_another_folder_is_not_brought_along() {
        let d = tmp("cue-subfolder");
        std::fs::create_dir_all(d.join("tracks")).unwrap();
        std::fs::write(d.join("tracks/game.bin"), b"disc").unwrap();
        std::fs::write(d.join("game.cue"), "FILE \"tracks/game.bin\" BINARY\n  TRACK 01 MODE2/2352\n").unwrap();
        assert!(sheet_tracks(&d.join("game.cue")).is_empty());
    }

    #[test]
    fn rom_game_version_and_byte_order() {
        let d = tmp("n64id");
        let mut h = vec![0u8; 128];
        h[..4].copy_from_slice(&[0x80, 0x37, 0x12, 0x40]);
        h[0x3B] = b'N';
        h[0x3C] = b'P';
        h[0x3D] = b'D';
        h[0x3E] = b'E';
        h[0x3F] = 0;
        h[100] = 0xAB;
        let rom = d.join("pd.z64");
        std::fs::write(&rom, &h).unwrap();
        let p = with_copy(serde_json::json!({ "formats": [{ "type": "file" }], "into": "data", "name": "pd.ntsc-final.z64", "check": { "n64_region": "E", "n64_id": "PD", "n64_rev": 1 } }));
        let g = p.main_copy().unwrap();
        assert!(check_copy(&g, &rom).unwrap_err().contains("different version"));
        h[0x3F] = 1;
        std::fs::write(&rom, &h).unwrap();
        assert!(check_copy(&g, &rom).is_ok());
        h[0x3C] = b'G';
        h[0x3D] = b'E';
        std::fs::write(&rom, &h).unwrap();
        assert_eq!(check_copy(&g, &rom).unwrap_err(), "That ROM is a different game.");
        // A .v64 placed as .z64 comes out in .z64 order.
        h[0x3C] = b'P';
        h[0x3D] = b'D';
        let mut v = h.clone();
        v.chunks_mut(2).for_each(|c| c.swap(0, 1));
        let vrom = d.join("pd.v64");
        std::fs::write(&vrom, &v).unwrap();
        assert!(check_copy(&g, &vrom).is_ok());
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        p.place(&install, Some(&vrom)).unwrap();
        assert_eq!(std::fs::read(install.join("data/pd.ntsc-final.z64")).unwrap(), h);
    }

    #[test]
    fn toml_edits_keep_the_rest() {
        let d = tmp("toml");
        let p = d.join("a.toml");
        std::fs::write(&p, "# comment\nfullscreen = true # mine\nname = \"x y\"\n").unwrap();
        let mut f = File::open(p.clone(), "toml");
        assert_eq!(f.get("fullscreen").as_deref(), Some("true"));
        assert_eq!(f.get("name").as_deref(), Some("\"x y\""));
        f.set("fullscreen", "false");
        f.set("new_key", "3");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "# comment\nfullscreen = false # mine\nname = \"x y\"\nnew_key = 3\n");
    }

    #[test]
    fn toml_single_quotes_with_a_space_are_one_value() {
        let d = tmp("toml-quotes");
        let p = d.join("a.toml");
        std::fs::write(&p, "one = 'C:/My Games/#1' # mine\nthree = '''C:/Bob's Games/a'''\n").unwrap();
        let mut f = File::open(p.clone(), "toml");
        assert_eq!(f.get("one").as_deref(), Some("'C:/My Games/#1'"));
        assert_eq!(f.get("three").as_deref(), Some("'''C:/Bob's Games/a'''"));
        f.set("one", "'D:/x y'");
        f.set("three", "'''D:/x y'''");
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "one = 'D:/x y' # mine\nthree = '''D:/x y'''\n");
    }

    #[test]
    fn toml_escaped_quotes_are_part_of_their_value() {
        let d = tmp("toml-escaped-quotes");
        let p = d.join("a.toml");
        std::fs::write(&p, r#"k = "say \"'hello\"' later" # mine"#).unwrap();
        let mut f = File::open(p.clone(), "toml");
        assert_eq!(f.get("k").as_deref(), Some(r#""say \"'hello\"' later""#));
        f.set("k", r#""x""#);
        f.save().unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "k = \"x\" # mine\n");
    }

    #[test]
    fn fifa_setup_and_settings() {
        let d = tmp("fifa");
        std::fs::write(d.join("portable.txt"), "").unwrap();
        std::fs::write(d.join("fifawc14.exe"), "").unwrap();
        let p = find(&d, "", &as_release(FIFA), "windows").unwrap();
        p.prepare(&d, Some(Path::new("C:\\Games\\FIFA 14.iso"))).unwrap();
        let t = std::fs::read_to_string(d.join("fifawc14.toml")).unwrap();
        assert!(t.contains("game_data_root = \"C:/Games/FIFA 14.iso\""), "{t}");
        assert!(t.contains("gpu_plugin = \"xenos\""));
        assert!(t.contains("frame_rate_floor = 60"));
        let picks = BTreeMap::new();
        let cur = p.current(&d, &picks);
        let res = p.settings.iter().position(|s| s.id == "resolution").unwrap();
        assert_eq!(cur[res].0, 0);
        p.pick(&d, "resolution", 1).unwrap();
        assert_eq!(p.current(&d, &picks)[res].0, 1);
        // Window size only applies in a window.
        let size = p.settings.iter().position(|s| s.id == "window_size").unwrap();
        assert!(!p.current(&d, &picks)[size].1);
        p.pick(&d, "window", 2).unwrap();
        assert!(p.current(&d, &picks)[size].1);
        let (exe, args) = p.command(&d, None, &picks).unwrap();
        assert!(exe.ends_with("fifawc14.exe"));
        assert_eq!(args, vec!["--from_launcher"]);
    }

    #[test]
    fn streetball_command() {
        let d = tmp("sb");
        std::fs::create_dir_all(d.join("bin")).unwrap();
        std::fs::write(d.join("bin").join(if cfg!(windows) { "street-game.exe" } else { "street-game" }), "").unwrap();
        let mut p = find(&d, "", &as_release(STREETBALL), crate::assets::os_now()).unwrap();
        // As profile_of fills them in from what's picked.
        p.input_paths.insert("game".into(), PathBuf::from("/isos/nbas2.iso"));
        let mut picks = BTreeMap::new();
        picks.insert("intro".to_string(), 1usize);
        let (exe, args) = p.command(&d, Some(Path::new("/isos/nbas2.iso")), &picks).unwrap();
        assert!(exe.parent().unwrap().ends_with("bin"));
        assert_eq!(args, vec!["--iso", "/isos/nbas2.iso", "--no-intro"]);
    }

    #[test]
    fn disc_checks() {
        let d = tmp("iso");
        // A tiny ISO 9660 image with SLUS_206.51 in its top folder.
        let mut img = vec![0u8; 20 * 2048];
        img[16 * 2048 + 1..16 * 2048 + 6].copy_from_slice(b"CD001");
        let root = 16 * 2048 + 156;
        img[root + 2..root + 6].copy_from_slice(&18u32.to_le_bytes());
        img[root + 10..root + 14].copy_from_slice(&2048u32.to_le_bytes());
        let name = b"SLUS_206.51;1";
        let e = 18 * 2048;
        img[e] = (33 + name.len()) as u8;
        img[e + 32] = name.len() as u8;
        img[e + 33..e + 33 + name.len()].copy_from_slice(name);
        let iso = d.join("game.iso");
        std::fs::write(&iso, &img).unwrap();
        let g = GameCopy { kind: "iso".into(), label: String::new(), check: Check { iso9660: "SLUS_206.51".into(), ..Default::default() }, ..Default::default() };
        assert!(check_copy(&g, &iso).is_ok());
        let g2 = GameCopy { check: Check { iso9660: "SLUS_999.99".into(), ..Default::default() }, ..g.clone() };
        assert!(check_copy(&g2, &iso).is_err());
        assert!(check_copy(&g, &d).is_err());
    }

    /// A raw (2352-byte sector) CD track, as in a PlayStation .bin, with SLUS_000.01 in its top folder.
    fn raw_track() -> Vec<u8> {
        let sector = |n: usize| n * 2352 + 24;
        let mut img = vec![0u8; 20 * 2352];
        let pvd = sector(16);
        img[pvd + 1..pvd + 6].copy_from_slice(b"CD001");
        img[pvd + 158..pvd + 162].copy_from_slice(&18u32.to_le_bytes());
        img[pvd + 166..pvd + 170].copy_from_slice(&2048u32.to_le_bytes());
        let name = b"SLUS_000.01;1";
        let e = sector(18);
        img[e] = (33 + name.len()) as u8;
        img[e + 32] = name.len() as u8;
        img[e + 33..e + 33 + name.len()].copy_from_slice(name);
        img
    }

    fn racer_copy(label: &str) -> GameCopy {
        GameCopy { kind: "iso".into(), label: label.into(), check: Check { iso9660: "SLUS_000.01".into(), ..Default::default() }, ..Default::default() }
    }

    /// A .cue for one raw data track named `track`.
    fn cue_for(d: &Path, track: &str) -> PathBuf {
        let cue = d.join("game.cue");
        std::fs::write(&cue, format!("FILE \"{track}\" BINARY\n  TRACK 01 MODE2/2352\n")).unwrap();
        cue
    }

    #[test]
    fn a_raw_bin_passes_an_iso9660_check() {
        let d = tmp("raw-bin");
        let bin = d.join("game.bin");
        std::fs::write(&bin, raw_track()).unwrap();
        assert!(check_copy(&racer_copy(""), &bin).is_ok());
    }

    #[test]
    fn a_cue_is_checked_through_its_data_track() {
        let d = tmp("cue-check");
        std::fs::write(d.join("game.bin"), raw_track()).unwrap();
        assert!(check_copy(&racer_copy(""), &cue_for(&d, "game.bin")).is_ok());
    }

    #[test]
    fn a_cue_without_its_tracks_is_refused() {
        let d = tmp("cue-no-tracks");
        let err = check_copy(&racer_copy(""), &cue_for(&d, "game.bin")).unwrap_err();
        assert!(err.contains("aren't beside"), "{err}");
    }

    #[test]
    fn a_game_that_reads_single_images_is_given_a_cues_bin() {
        let d = tmp("cue-hand-bin");
        std::fs::write(d.join("game.bin"), raw_track()).unwrap();
        let cue = cue_for(&d, "game.bin");
        assert_eq!(racer_copy("Your disc image of SkyRacer (USA).").file_for(&cue), d.join("game.bin"));
    }

    #[test]
    fn a_game_that_names_cue_is_given_the_cue() {
        let d = tmp("cue-hand-cue");
        std::fs::write(d.join("game.bin"), raw_track()).unwrap();
        let cue = cue_for(&d, "game.bin");
        assert_eq!(racer_copy("Pick the .cue file, with its .bin tracks beside it.").file_for(&cue), cue);
    }

    #[test]
    fn the_handed_file_reaches_the_games_environment() {
        let d = tmp("cue-env");
        std::fs::write(d.join("game.bin"), raw_track()).unwrap();
        let cue = cue_for(&d, "game.bin");
        let p: Profile = serde_json::from_str(r#"{"format":1,"game":{"kind":"iso","label":"Your disc image."},"start":{"program":["skyracer"],"env":{"GAME_BIN":"{game}"}}}"#).unwrap();
        let env = p.env_vars(&d, Some(&cue));
        assert!(env.iter().any(|(k, v)| k == "GAME_BIN" && v.ends_with("game.bin")), "{env:?}");
    }

    #[test]
    fn nup_build_id_checks_a_package_or_folder_by_content() {
        let d = tmp("nupcheck");
        let mut main = vec![0u8; 0x100];
        main[..4].copy_from_slice(b"NSO0");
        main[0x40..0x44].copy_from_slice(&[0xe0, 0xf3, 0xcc, 0xfa]);
        std::fs::create_dir_all(d.join("dump").join("exefs")).unwrap();
        std::fs::write(d.join("dump").join("exefs").join("main"), &main).unwrap();
        let g = |id: &str| GameCopy {
            kind: "iso_or_folder".into(),
            label: String::new(),
            check: Check { nup_build_id: id.into(), ..Default::default() },
            ..Default::default()
        };
        assert!(check_copy(&g("e0f3ccfa"), &d.join("dump")).is_ok());
        assert!(g("e0f3ccfa").proves(&d.join("dump")) && !g("11223344").proves(&d.join("dump")));
        let e = check_copy(&g("11223344"), &d.join("dump")).unwrap_err();
        assert!(e.contains("e0f3ccfa") && e.contains("11223344"), "{e}");
        // The folder around it: the one inside that has exefs is named.
        assert!(check_copy(&g("e0f3ccfa"), &d).unwrap_err().contains(&d.join("dump").display().to_string()));
        // A file is judged by its content, whatever it is called.
        std::fs::write(d.join("a.nup"), b"just text").unwrap();
        assert!(check_copy(&g("e0f3ccfa"), &d.join("a.nup")).unwrap_err().contains("isn't a Nintendo Switch .nup"));
        assert!(g("e0f3ccfa").identifies_by_contents() && g("e0f3ccfa").identifies());
        // No check, no change: any file is still accepted.
        assert!(check_copy(&g(""), &d.join("a.nup")).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn nup_build_id_leaves_a_switch_nsp_or_xci_to_its_other_checks() {
        use crate::nup::tests::{nso, package};
        let d = tmp("nup-mixed");
        let mut id = [0u8; 32];
        id[..4].copy_from_slice(&[0xe0, 0xf3, 0xcc, 0xfa]);
        std::fs::create_dir_all(d.join("dump").join("exefs")).unwrap();
        std::fs::write(d.join("dump").join("exefs").join("main"), nso(&id)).unwrap();
        std::fs::write(d.join("game.nup"), package(&[(0, vec![("main", nso(&id), 0)])])).unwrap();
        // An input that takes a folder or an NSP/XCI (with keys), with the base game's title ID.
        let g = |build: &str| GameCopy {
            kind: "iso_or_folder".into(),
            label: "Your game folder, or .xci/.nsp with keys.".into(),
            check: Check { nup_build_id: build.into(), ids: vec!["01002DA013484000".into()], ..Default::default() },
            ..Default::default()
        };
        // Its build can't be read without keys, so it's checked by its title ID, not refused.
        for name in ["Game [01002DA013484000][v0].nsp", "Game [01002DA013484000][v0].xci", "Game.NSP"] {
            std::fs::write(d.join(name), [0u8; 0x200]).unwrap();
            assert!(check_copy(&g("e0f3ccfa"), &d.join(name)).is_ok(), "{name}");
            assert!(!g("e0f3ccfa").identifies_copy(&d.join(name), false), "{name}");
        }
        // A title update (its own title ID) and another game are still refused by ids.
        std::fs::write(d.join("Game [01002DA013484800][v65536].nsp"), [0u8; 0x200]).unwrap();
        assert!(check_copy(&g("e0f3ccfa"), &d.join("Game [01002DA013484800][v65536].nsp")).is_err());
        std::fs::write(d.join("Other [0100000000010000][v0].xci"), [0u8; 0x200]).unwrap();
        assert!(check_copy(&g("e0f3ccfa"), &d.join("Other [0100000000010000][v0].xci")).unwrap_err().contains("different game"));
        // A folder and a .nup are still read for their build: the right one passes, a wrong one doesn't.
        for copy in [d.join("dump"), d.join("game.nup")] {
            assert!(check_copy(&g("e0f3ccfa"), &copy).is_ok(), "{}", copy.display());
            assert!(check_copy(&g("11223344"), &copy).unwrap_err().contains("11223344"), "{}", copy.display());
            assert!(g("e0f3ccfa").identifies_copy(&copy, copy.is_dir()));
        }
        // Any other file still isn't a .nup.
        std::fs::write(d.join("game.bin"), b"text").unwrap();
        assert!(check_copy(&g("e0f3ccfa"), &d.join("game.bin")).unwrap_err().contains("isn't a Nintendo Switch .nup"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn nup_build_id_leaves_a_switch_nsz_or_xcz_to_its_other_checks() {
        // xcx-recomp takes .nup, .nsp, .xci, .nsz and .xcz on one input. An NSZ or XCZ is a
        // compressed NSP or XCI, so its build can't be read without keys either.
        let d = tmp("nup-compressed");
        let g = GameCopy {
            kind: "file".into(),
            label: "Your game".into(),
            check: Check { nup_build_id: "e0f3ccfa".into(), ids: vec!["01002DA013484000".into()], ..Default::default() },
            ..Default::default()
        };
        for name in ["Game [01002DA013484000][v0].nsz", "Game [01002DA013484000][v0].xcz", "GAME.NSZ", "GAME.XCZ"] {
            std::fs::write(d.join(name), [0u8; 0x200]).unwrap();
            assert!(check_copy(&g, &d.join(name)).is_ok(), "{name}");
            // Nothing was read from it, so it doesn't tell this game's copy from another's.
            assert!(!g.identifies_copy(&d.join(name), false), "{name}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A Switch game checked by its build and its title ID, as most Switch recomps' files are.
    fn switch_copy() -> GameCopy {
        GameCopy {
            kind: "file".into(),
            label: "Your game".into(),
            check: Check { nup_build_id: "e0f3ccfa".into(), ids: vec!["01002DA013484000".into()], ..Default::default() },
            ..Default::default()
        }
    }

    #[test]
    fn a_switch_dump_whose_title_id_cant_be_read_isnt_counted_as_checked() {
        let d = tmp("checks-unread-dump");
        let p = d.join("GAME.XCZ");
        std::fs::write(&p, [0u8; 0x200]).unwrap();
        let checked = switch_copy().checks_copy(&p);
        let _ = std::fs::remove_dir_all(&d);
        assert!(switch_copy().checks_anything());
        assert!(!checked);
    }

    #[test]
    fn a_switch_dump_whose_title_id_was_read_is_counted_as_checked() {
        let d = tmp("checks-read-dump");
        let p = d.join("Game [01002DA013484000][v0].nsz");
        std::fs::write(&p, [0u8; 0x200]).unwrap();
        let checked = switch_copy().checks_copy(&p);
        let _ = std::fs::remove_dir_all(&d);
        assert!(checked);
    }

    #[test]
    fn ids_refuse_an_nsz_or_xcz_of_the_games_update() {
        let d = tmp("ids-compressed-update");
        let g = GameCopy {
            kind: "file".into(),
            label: "Your game".into(),
            check: Check { nup_build_id: "e0f3ccfa".into(), ids: vec!["01002DA013484000".into()], ..Default::default() },
            ..Default::default()
        };
        for name in ["Game [01002DA013484800][v65536].nsz", "Game [01002DA013484800][v65536].XCZ"] {
            std::fs::write(d.join(name), [0u8; 0x200]).unwrap();
            assert!(check_copy(&g, &d.join(name)).is_err(), "{name}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn nup_build_id_reads_a_nup_named_nsz_by_its_content() {
        use crate::nup::tests::{nso, package};
        let d = tmp("nup-as-nsz");
        let mut id = [0u8; 32];
        id[..4].copy_from_slice(&[0xe0, 0xf3, 0xcc, 0xfa]);
        std::fs::write(d.join("game.nsz"), package(&[(0, vec![("main", nso(&id), 0)])])).unwrap();
        let g = |build: &str| GameCopy {
            kind: "file".into(),
            label: "Your game".into(),
            check: Check { nup_build_id: build.into(), ..Default::default() },
            ..Default::default()
        };
        assert!(check_copy(&g("e0f3ccfa"), &d.join("game.nsz")).is_ok());
        assert!(check_copy(&g("11223344"), &d.join("game.nsz")).unwrap_err().contains("11223344"));
        assert!(g("e0f3ccfa").identifies_copy(&d.join("game.nsz"), false));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn nup_build_id_still_refuses_a_file_that_isnt_a_switch_dump() {
        let d = tmp("nup-other-file");
        let g = GameCopy {
            kind: "file".into(),
            label: "Your game".into(),
            check: Check { nup_build_id: "e0f3ccfa".into(), ..Default::default() },
            ..Default::default()
        };
        std::fs::write(d.join("game.iso"), [0u8; 0x200]).unwrap();
        assert!(check_copy(&g, &d.join("game.iso")).unwrap_err().contains("isn't a Nintendo Switch .nup"));
        std::fs::write(d.join("game.zip"), b"PK\x03\x04").unwrap();
        assert!(check_copy(&g, &d.join("game.zip")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_games_own_build_folder_is_not_a_copy() {
        // Hookshot's and Longshot's builders keep what they built from in their output folder, in a
        // hidden folder of their own. That's the builder's private layout, not the player's copy:
        // handed back to the builder as its copy, it refuses it (#215). Only a real copy counts.
        let d = tmp("nup-build-folder");
        let mut main = vec![0u8; 0x100];
        main[..4].copy_from_slice(b"NSO0");
        main[0x40..0x44].copy_from_slice(&[0xe0, 0xf3, 0xcc, 0xfa]);
        let build = d.join("Longshot");
        std::fs::create_dir_all(build.join(".longshot_exefs")).unwrap();
        std::fs::create_dir_all(build.join("romfs")).unwrap();
        std::fs::create_dir_all(build.join("bin")).unwrap();
        std::fs::write(build.join(".longshot_exefs").join("main"), &main).unwrap();
        std::fs::write(build.join("bin").join("longshot.exe"), b"").unwrap();
        let need = GameCopy {
            kind: "iso_or_folder".into(),
            label: String::new(),
            check: Check { nup_build_id: "e0f3ccfa".into(), ..Default::default() },
            ..Default::default()
        };
        assert!(check_copy(&need, &build).is_err());
        // Nor is the player pointed at it from the folder around it.
        let around = check_copy(&need, &d).unwrap_err();
        assert!(!around.contains(&build.display().to_string()), "{around}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn start_env_fills_in_and_keeps_out_what_it_must() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["g.exe"],"env":{"SDL_GAMECONTROLLER_USE_BUTTON_LABELS":"0","GAME_DATA":"{install}/data","PATH":"x","RECOMPLAUNCHER_MODE":"y","1BAD":"z"}}}"#).unwrap();
        let e = p.env_vars(Path::new("/games/x"), None);
        assert!(e.contains(&("SDL_GAMECONTROLLER_USE_BUTTON_LABELS".to_string(), "0".to_string())));
        assert!(e.iter().any(|(k, v)| k == "GAME_DATA" && v.ends_with("data") && v.contains("games")));
        assert_eq!(e.len(), 2, "PATH, the launcher's own and bad names stay out: {e:?}");
        assert!(env_name_ok("_X1") && !env_name_ok("A-B") && !env_name_ok("path"));
    }

    #[test]
    fn data_fills_in_as_the_recompdata_folder_in_the_game() {
        let install = Path::new("/games/x");
        assert_eq!(path_in("{data}", install, None), install.join("recompdata"));
        assert_eq!(path_in("{data}/cache", install, None), install.join("recompdata").join("cache"));
    }

    #[test]
    fn prepare_env_fills_in_and_keeps_out_what_it_must() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["b.exe"],"env":{"BUILD_CACHE":"{data}/cache","DISC":"{game}","TEMP":"x","RECOMPLAUNCHER_DATA":"y"}}}"#).unwrap();
        let pr = p.prepare.unwrap();
        let e = pr.env_vars(Path::new("/games/x"), Some(Path::new("/isos/x.iso")));
        let get = |k: &str| e.iter().find(|(n, _)| n == k).map(|(_, v)| PathBuf::from(v));
        assert_eq!(get("BUILD_CACHE"), Some(Path::new("/games/x").join("recompdata").join("cache")));
        assert_eq!(get("DISC"), Some(PathBuf::from("/isos/x.iso")));
        assert_eq!(e.len(), 2, "TEMP and the launcher's own names stay out: {e:?}");
    }

    #[test]
    fn prepare_env_run_again_without_the_copy_leaves_out_what_names_it() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["b.exe"],"keeps_copy":true,"env":{"BUILD_CACHE":"{data}/cache","DISC":"{game}"}}}"#).unwrap();
        let e = p.prepare.unwrap().env_vars(Path::new("/games/x"), None);
        let names: Vec<&str> = e.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["BUILD_CACHE"]);
    }

    #[test]
    fn prepare_env_takes_named_inputs_and_drops_a_missing_one() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["b.exe"],"env":{"PATCH":"{input:patch}","DLC":"{input:dlc}"}}}"#).unwrap();
        let given = BTreeMap::from([("patch".to_string(), PathBuf::from("/files/patch.zip"))]);
        let pr = p.prepare.unwrap().with_inputs(&given, false);
        let e = pr.env_vars(Path::new("/games/x"), None);
        assert_eq!(e, vec![("PATCH".to_string(), "/files/patch.zip".to_string())]);
    }

    #[test]
    fn a_prepare_without_env_writes_none() {
        // Setups fingerprinted from the profile before prepare.env existed stay set up.
        let p: Profile = serde_json::from_str(r#"{"format":1,"prepare":{"program":["b.exe"]}}"#).unwrap();
        assert!(!serde_json::to_string(&p.prepare.unwrap()).unwrap().contains("env"));
    }
}

#[cfg(test)]
mod build_here_tests {
    use super::*;

    fn prof(v: serde_json::Value) -> Profile {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn a_build_already_made_plays_without_the_copy() {
        let dir = std::env::temp_dir().join(format!("rl-b51-built-{}", std::process::id()));
        let game = dir.join("Games").join("Hopper");
        std::fs::create_dir_all(&game).unwrap();
        let done = game.join("hopper_prepared.bin");
        let base = serde_json::json!({
            "game": { "kind": "iso_or_folder", "label": "Your copy" },
            "prepare": { "program": ["HopperBuilder.exe"], "args": ["--prepare", "--game", "{game}"], "done": [done.to_string_lossy()] },
            "start": { "program": ["Hopper.exe"], "args": ["--play", game.to_string_lossy()] },
            "folders": { "game": [{ "path": game.to_string_lossy() }] }
        });
        let p = prof(base.clone());
        assert_eq!(p.build_done(&dir), Some(false), "one done file missing asks for the copy");
        std::fs::write(&done, b"x").unwrap();
        assert_eq!(p.build_done(&dir), Some(true));
        assert!(!p.start_uses_game());
        // A start that hands the game the copy still asks for it.
        let mut v = base.clone();
        v["start"]["args"] = serde_json::json!(["--disc", "{game}"]);
        assert!(prof(v).start_uses_game());
        let mut v = base.clone();
        v["start"]["env"] = serde_json::json!({ "DISC": "{game}" });
        assert!(prof(v).start_uses_game());
        // One path for done works too.
        let mut v = base.clone();
        v["prepare"]["done"] = serde_json::json!(done.to_string_lossy());
        assert_eq!(prof(v).prepare.unwrap().done.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// `game` read as named inputs: every rule it had lands on the input it becomes, so the same code
/// checks, unpacks and places it as before.
#[cfg(test)]
mod lift_tests {
    use super::*;

    /// The rules of a copy, as one value: what `game` had, or what an input gives back.
    fn rules(g: &GameCopy) -> Value {
        serde_json::json!({
            "kind": g.kind, "label": g.label, "check": serde_json::to_value(&g.check).unwrap(), "dumps": serde_json::to_value(&g.dumps).unwrap(),
            "into": g.into, "name": g.name, "extract": g.extract, "contains": g.contains,
        })
    }

    /// Lifts one profile and checks it: `game` gone, an input `game` first with the same rules,
    /// `game.update` as input `update` with the same rules, everything else as it was.
    fn lifts_the_same(what: &str, p: &Profile) {
        let Some(before) = p.game.clone() else { return };
        let mut after = p.clone();
        after.lift_game();
        assert!(after.game.is_none(), "{what}: game still there");
        let game = after.inputs.iter().find(|i| i.id == "game").unwrap_or_else(|| panic!("{what}: no input game"));
        assert_eq!(rules(&game.as_copy()), rules(&before), "{what}: the copy's rules changed");
        assert_eq!(after.main_input().map(|i| i.id.as_str()), Some("game"), "{what}: game isn't the main input");
        if let Some(up) = before.update.as_ref() {
            let lifted = after.inputs.iter().find(|i| i.id == "update").unwrap_or_else(|| panic!("{what}: no input update")).as_extra();
            assert_eq!(serde_json::to_value(&lifted).unwrap(), serde_json::to_value(up).unwrap(), "{what}: the update's rules changed");
        }
        let start = |p: &Profile| serde_json::to_value(&p.start).unwrap();
        let prepare = |p: &Profile| serde_json::to_value(&p.prepare).unwrap();
        assert_eq!(start(&after), start(p), "{what}: start changed");
        assert_eq!(prepare(&after), prepare(p), "{what}: prepare changed");
        let own: Vec<&str> = after.inputs.iter().filter(|i| !i.lifted).map(|i| i.id.as_str()).collect();
        let was: Vec<&str> = p.inputs.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(own, was, "{what}: the manifest's own inputs changed");
        let ok_before = crate::inputs::validate(p).is_ok();
        assert!(crate::inputs::validate(&after).is_ok() || !ok_before, "{what}: valid before, not after: {:?}", crate::inputs::validate(&after));
    }

    #[test]
    fn the_examples_lift_with_every_rule() {
        for (n, text) in [FIFA, STREETBALL, ACHIEVEMENTS].iter().enumerate() {
            let p: Profile = serde_json::from_str(text).unwrap();
            lifts_the_same(&format!("example {n}"), &p);
        }
    }

    /// The developers' manifests (`RL_CORPUS`: a folder with `manifests/`), kept out of the
    /// repository. Every one with `game` lifts the same,
    /// and none that read before fails to read now.
    #[test]
    fn the_corpus_lifts_with_every_rule() {
        let Some(root) = std::env::var_os("RL_CORPUS").map(PathBuf::from) else { return };
        let mut lifted = 0;
        let mut unreadable = 0;
        for e in std::fs::read_dir(root.join("manifests")).unwrap().flatten() {
            let what = e.file_name().to_string_lossy().to_string();
            let Ok(raw) = serde_json::from_slice::<Value>(&std::fs::read(e.path()).unwrap()) else { continue };
            // One that doesn't read is dropped by every launcher alike (a value of the wrong type):
            // dropping deny_unknown_fields only lets more read, never fewer.
            let p = match serde_json::from_value::<Profile>(raw) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("{what}: doesn't read: {e}");
                    unreadable += 1;
                    continue;
                }
            };
            if p.game.is_some() {
                lifted += 1;
            }
            lifts_the_same(&what, &p);
        }
        assert!(lifted >= 170, "only {lifted} manifests with game");
        assert!(unreadable <= 2, "{unreadable} manifests don't read");
    }

    #[test]
    fn an_unknown_input_field_is_ignored() {
        let p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "inputs": [{ "id": "base", "label": "Base", "formats": [{ "type": "file", "future": 1 }], "future": true }] })).unwrap();
        assert_eq!(p.inputs[0].id, "base");
        assert!(crate::inputs::validate(&p).is_ok());
    }

    #[test]
    fn an_input_the_manifest_declares_as_game_stays_its_own() {
        let mut p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "game": { "kind": "folder", "label": "Old" }, "inputs": [{ "id": "game", "label": "Mine", "formats": [{ "type": "file" }] }] })).unwrap();
        p.lift_game();
        assert_eq!(p.inputs.len(), 1);
        assert_eq!(p.inputs[0].label, "Mine");
    }

    #[test]
    fn the_main_input_fills_in_as_the_game_is_given_it() {
        let d = std::env::temp_dir().join(format!("rl-main-handed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("Game (USA).cue"), "FILE \"Game (USA).bin\" BINARY\n  TRACK 01 MODE2/2352\n").unwrap();
        std::fs::write(d.join("Game (USA).bin"), b"disc").unwrap();
        let mut p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "game": { "kind": "iso", "label": "Your disc" }, "start": { "program": ["g"], "args": ["--disc={input:game}"] } })).unwrap();
        p.lift_game();
        let mut g = crate::library::Installed { path: d.join("install"), ..Default::default() };
        g.setup_inputs.insert("game".into(), d.join("Game (USA).cue"));
        // Its label doesn't name .cue: the game gets the disc's data track, as with {game}.
        assert_eq!(crate::inputs::available(&p, &g, &d)["game"], d.join("Game (USA).bin"));
        p.inputs[0].label = "Pick the .cue file".into();
        assert_eq!(crate::inputs::available(&p, &g, &d)["game"], d.join("Game (USA).cue"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_input_can_have_every_rule_game_had() {
        let p: Profile = serde_json::from_value(serde_json::json!({ "format": 1, "inputs": [{
            "id": "disc", "label": "Your disc", "formats": [{ "type": "file" }, { "type": "folder" }],
            "check": { "iso9660": "SLUS_206.51" }, "dumps": [{ "name": "USA", "crc32": "0011aabb" }],
            "contains": ["SYSTEM.CNF"], "into": "game", "extract": "iso9660"
        }]})).unwrap();
        let g = p.inputs[0].as_copy();
        assert_eq!((g.kind.as_str(), g.check.iso9660.as_str(), g.dumps.len(), g.into.as_str(), g.extract.as_str()), ("iso_or_folder", "SLUS_206.51", 1, "game", "iso9660"));
        assert_eq!(g.contains, ["SYSTEM.CNF"]);
        assert_eq!(p.main_input().unwrap().id, "disc");
    }
}

/// A dump the player moved or deleted leaves a link in the game's folder that points nowhere: it
/// counts as missing, and the next place puts the copy picked now there instead.
#[cfg(test)]
mod dead_link_tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-dead-link-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn folder_copy() -> Profile {
        let input = serde_json::json!({ "id": "game", "label": "Your copy", "formats": [{ "type": "folder" }], "into": "data", "contains": ["Media"] });
        serde_json::from_value(serde_json::json!({ "format": 1, "inputs": [input], "start": { "program": ["g"] } })).unwrap()
    }

    /// A dump with its Media folder, linked into the game's data folder as place does.
    fn linked(d: &Path, name: &str) -> PathBuf {
        let dump = d.join(name);
        std::fs::create_dir_all(dump.join("Media")).unwrap();
        std::fs::write(dump.join("Media").join("a.bin"), name).unwrap();
        dump
    }

    #[test]
    fn a_link_to_a_dump_that_is_gone_counts_as_missing_and_is_placed_again() {
        let d = dir("gone");
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        let p = folder_copy();
        let old = linked(&d, "old-dump");
        p.place(&install, Some(&old)).unwrap();
        assert!(p.missing_after_place(&install).is_empty());
        std::fs::remove_dir_all(&old).unwrap();
        let media = install.join("data").join("Media");
        assert!(dead_link(&media));
        assert_eq!(p.missing_after_place(&install), vec!["Media".to_string()]);
        assert!(p.already_in_place(&install).is_none());
        // Picked again from where it is now: placed, not skipped.
        let new = linked(&d, "new-dump");
        p.place(&install, Some(&new)).unwrap();
        assert!(p.missing_after_place(&install).is_empty());
        assert_eq!(std::fs::read(media.join("a.bin")).unwrap(), b"new-dump");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_working_link_and_a_folder_the_launcher_didnt_place_stay() {
        let d = dir("stay");
        let install = d.join("game");
        let own = install.join("data").join("Media");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("mine.bin"), b"the player's").unwrap();
        let p = folder_copy();
        let dump = linked(&d, "dump");
        p.place(&install, Some(&dump)).unwrap();
        // Not a link: never taken away, whatever's picked.
        assert!(!dead_link(&own));
        assert_eq!(std::fs::read(own.join("mine.bin")).unwrap(), b"the player's");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn taking_a_dead_link_away_leaves_what_it_pointed_to() {
        let d = dir("remove");
        let install = d.join("game");
        std::fs::create_dir_all(&install).unwrap();
        let p = folder_copy();
        let dump = linked(&d, "dump");
        p.place(&install, Some(&dump)).unwrap();
        let media = install.join("data").join("Media");
        // A link that still works is no dead link, and the dump is left as it is.
        assert!(!dead_link(&media));
        remove_link(&media).unwrap();
        assert!(dump.join("Media").join("a.bin").is_file());
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// A Windows-only game's setup step on Linux runs through Proton, as its game does.
#[cfg(all(test, not(windows)))]
mod proton_step_tests {
    use super::*;

    #[test]
    fn a_windows_setup_program_runs_through_proton_with_windows_paths() {
        let d = std::env::temp_dir().join(format!("rl-proton-step-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("Builder.exe"), b"MZ").unwrap();
        std::fs::write(d.join("builder.sh"), b"#!/bin/sh").unwrap();
        let step = |program: &str| Prepare { program: vec![program.into()], args: vec!["--disc={input:disc}".into()], ..Default::default() };
        assert!(step("Builder.exe").through_proton(&d));
        assert!(!step("builder.sh").through_proton(&d));
        // Not in the release: nothing to run through anything.
        assert!(!step("Missing.exe").through_proton(&d));
        let paths = BTreeMap::from([("disc".to_string(), PathBuf::from("/home/me/Games/disc.iso"))]);
        assert_eq!(step("Builder.exe").with_inputs(&paths, true).args, [r"--disc=Z:\home\me\Games\disc.iso"]);
        assert_eq!(step("builder.sh").with_inputs(&paths, false).args, ["--disc=/home/me/Games/disc.iso"]);
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// One release for every system lists a program for each (Setup.cmd and setup.sh):
/// the one made for the build here runs, on start and on the setup step alike.
#[cfg(test)]
mod listed_program_tests {
    use super::*;

    fn folder(n: &str, files: &[&str]) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-listed-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for f in files {
            std::fs::write(d.join(f), b"#!/bin/sh\n").unwrap();
        }
        d
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|n| n.to_string()).collect()
    }

    #[test]
    fn a_windows_build_runs_the_windows_program_of_the_list() {
        let d = folder("win", &["setup.sh", "Setup.cmd"]);
        let got = listed_program(&d, &names(&["setup.sh", "Setup.cmd"]), true);
        assert_eq!(got, Some((1, d.join("Setup.cmd"))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_native_build_runs_the_native_program_of_the_list() {
        let d = folder("native", &["Setup.cmd", "setup.sh"]);
        let got = listed_program(&d, &names(&["Setup.cmd", "setup.sh"]), false);
        assert_eq!(got, Some((1, d.join("setup.sh"))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_native_build_with_only_a_windows_program_still_runs_it() {
        let d = folder("only-win", &["Setup.cmd"]);
        let got = listed_program(&d, &names(&["Setup.cmd", "setup.sh"]), false);
        assert_eq!(got, Some((0, d.join("Setup.cmd"))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn two_native_programs_run_in_list_order() {
        let d = folder("order", &["Setup.cmd", "first.sh", "second.sh"]);
        let got = listed_program(&d, &names(&["Setup.cmd", "second.sh", "first.sh"]), false);
        assert_eq!(got, Some((1, d.join("second.sh"))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_program_not_in_the_folder_is_passed_over() {
        let d = folder("missing", &["setup.sh"]);
        let got = listed_program(&d, &names(&["Setup.cmd", "setup.sh"]), true);
        assert_eq!(got, Some((1, d.join("setup.sh"))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_setup_step_runs_the_program_made_for_this_system() {
        let d = folder("prepare", &["Setup.cmd", "setup.sh"]);
        let step = Prepare { program: names(&["Setup.cmd", "setup.sh"]), ..Default::default() };
        let want = if cfg!(windows) { "Setup.cmd" } else { "setup.sh" };
        assert_eq!(step.program_in(&d), Some(d.join(want)));
        assert!(!step.through_proton(&d));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn play_starts_the_program_made_for_this_system() {
        let d = folder("start", &["run.sh", "Game.exe"]);
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["run.sh","Game.exe"]}}"#).unwrap();
        let native_build = !cfg!(windows);
        let (exe, _) = p.command_for(&d, None, &BTreeMap::new(), !native_build).unwrap();
        let want = if cfg!(windows) { "Game.exe" } else { "run.sh" };
        assert_eq!(exe, d.join(want));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_windows_build_starts_the_windows_program_even_listed_second() {
        let d = folder("start-win", &["run.sh", "Game.exe"]);
        let p: Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["run.sh","Game.exe"]}}"#).unwrap();
        let (exe, _) = p.command_for(&d, None, &BTreeMap::new(), true).unwrap();
        assert_eq!(exe, d.join("Game.exe"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_setup_step_picks_the_same_kind_as_the_installed_build() {
        let d = folder("prepare-build", &["Setup.cmd", "setup.sh"]);
        let step = |windows_build| Prepare { program: names(&["setup.sh", "Setup.cmd"]), windows_build: Some(windows_build), ..Default::default() };
        assert_eq!(step(true).program_in(&d), Some(d.join("Setup.cmd")));
        assert_eq!(step(true).through_proton(&d), !cfg!(windows));
        assert_eq!(step(false).program_in(&d), Some(d.join("setup.sh")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_says_its_game_shows_its_own_discord_status() {
        let p: Profile = serde_json::from_str(r#"{"format":1,"handles_discord_presence":true}"#).unwrap();
        assert!(p.handles_discord_presence);
    }

    #[test]
    fn a_profile_without_the_discord_field_stays_as_it_was() {
        let p: Profile = serde_json::from_str(r#"{"format":1}"#).unwrap();
        assert!(!p.handles_discord_presence);
        assert!(serde_json::to_value(&p).unwrap().get("handles_discord_presence").is_none());
    }

    /// A Windows game on Linux: its folder, the prefix's Windows user folder and its setup file, as
    /// the launcher reads it for that game.
    #[cfg(not(windows))]
    fn windows_game(name: &str, file: serde_json::Value) -> (PathBuf, PathBuf, Profile) {
        let root = folder(name, &[]);
        let (install, user) = (root.join("game"), root.join("pfx/drive_c/users/steamuser"));
        std::fs::create_dir_all(&install).unwrap();
        std::fs::write(install.join("Hopper.exe"), b"MZ").unwrap();
        let p: Profile = serde_json::from_value(file).unwrap();
        (install, user.clone(), p.kept_in(Some(user)))
    }

    /// A setup file with one setting, kept in `file`.
    #[cfg(not(windows))]
    fn one_setting(file: serde_json::Value) -> serde_json::Value {
        serde_json::json!({ "format": 1, "start": { "program": ["Hopper.exe"] },
            "config": [{ "id": "main", "file": file, "format": "ini", "new": { "Video/quality": "low" } }],
            "settings": [{ "id": "quality", "label": "Quality", "in": "main",
                "choices": [{ "label": "Low", "set": { "Video/quality": "low" } }, { "label": "High", "set": { "Video/quality": "high" } }] }] })
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_games_setting_goes_to_the_file_it_reads_in_the_prefix() {
        let (install, user, p) = windows_game("prefix-setting", one_setting(serde_json::json!([{ "path": "{documents}/Hopper/hopper.ini" }])));
        p.pick(&install, "quality", 1).unwrap();
        let written = std::fs::read_to_string(user.join("Documents/Hopper/hopper.ini")).unwrap();
        assert!(written.contains("quality=high"), "{written}");
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_games_file_is_looked_for_in_the_prefix() {
        let list = serde_json::json!([{ "path": "{local}/Hopper/hopper.ini", "if": "{local}/Hopper" }, { "path": "{install}/hopper.ini" }]);
        let (install, user, p) = windows_game("prefix-if", one_setting(list));
        assert_eq!(place(&p.config[0].file, &install, p.prefix_user.as_deref()), Some(install.join("hopper.ini")));
        std::fs::create_dir_all(user.join("AppData/Local/Hopper")).unwrap();
        assert_eq!(place(&p.config[0].file, &install, p.prefix_user.as_deref()), Some(user.join("AppData/Local/Hopper/hopper.ini")));
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_games_settings_come_back_to_the_prefix_after_an_update() {
        let (install, user, p) = windows_game("prefix-kept", one_setting(serde_json::json!([{ "path": "{config}/Hopper/hopper.ini" }])));
        p.pick(&install, "quality", 1).unwrap();
        let kept = p.kept(&install);
        let file = user.join("AppData/Roaming/Hopper/hopper.ini");
        std::fs::write(&file, "[Video]\nquality=low\n").unwrap();
        p.restore(&install, &kept);
        assert!(std::fs::read_to_string(&file).unwrap().contains("quality=high"));
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_games_folders_are_the_prefixs() {
        let file = serde_json::json!({ "format": 1, "folders": { "logs": [{ "path": "{local}/Hopper/logs" }] } });
        let (install, user, p) = windows_game("prefix-folder", file);
        assert_eq!(p.folder("logs", &install), Some(user.join("AppData/Local/Hopper/logs")));
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_game_is_given_the_prefixs_folders_as_windows_names_them() {
        let file = serde_json::json!({ "format": 1,
            "start": { "program": ["Hopper.exe"], "args": ["--user-dir={local}/Hopper"], "env": { "HOPPER_HOME": "{documents}/Hopper" } } });
        let (install, _, p) = windows_game("prefix-args", file);
        assert_eq!(p.args_for(&install, None, &BTreeMap::new()), [r"--user-dir=C:\users\steamuser\AppData\Local/Hopper"]);
        assert_eq!(p.env_vars(&install, None), [("HOPPER_HOME".to_string(), r"C:\users\steamuser\Documents/Hopper".to_string())]);
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_game_without_a_start_is_given_windows_paths_too() {
        let file = serde_json::json!({ "format": 1,
            "settings": [{ "id": "where", "label": "Folder", "in": "args", "choices": [{ "label": "Local", "args": ["--data={local}/Hopper"] }] }] });
        let (install, _, p) = windows_game("prefix-setting-args", file);
        let picks = BTreeMap::from([("where".to_string(), 0)]);
        assert_eq!(p.setting_args(&install, &install.join("Hopper.exe"), &picks), [r"--data=C:\users\steamuser\AppData\Local/Hopper"]);
    }

    #[test]
    #[cfg(not(windows))]
    fn a_path_written_in_a_windows_games_json_file_has_forward_slashes() {
        let file = serde_json::json!({ "format": 1, "start": { "program": ["Hopper.exe"] },
            "config": [{ "id": "main", "file": [{ "path": "{install}/hopper.json" }], "format": "json", "always": { "code": "{local}/Hopper/code" } }] });
        let (install, _, p) = windows_game("prefix-json", file);
        p.prepare(&install, None).unwrap();
        let written: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(install.join("hopper.json")).unwrap()).unwrap();
        assert_eq!(written["code"], "C:/users/steamuser/AppData/Local/Hopper/code");
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_games_setup_step_is_done_when_its_file_is_in_the_prefix() {
        let file = serde_json::json!({ "format": 1, "prepare": { "program": ["Hopper.exe"], "done": ["{config}/Hopper/game.dll"] } });
        let (install, user, p) = windows_game("prefix-done", file);
        assert_eq!(p.build_done(&install), Some(false));
        std::fs::create_dir_all(user.join("AppData/Roaming/Hopper")).unwrap();
        std::fs::write(user.join("AppData/Roaming/Hopper/game.dll"), b"x").unwrap();
        assert_eq!(p.build_done(&install), Some(true));
    }

    #[test]
    #[cfg(not(windows))]
    fn a_folder_a_windows_game_was_built_into_is_looked_for_in_the_prefix() {
        let file = serde_json::json!({ "format": 1, "prepare": { "program": ["Hopper.exe"] },
            "start": { "program": ["Hopper.exe"], "args": ["--play", "{local}/Hopper"] } });
        let (install, user, p) = windows_game("prefix-built", file);
        let built = user.join("AppData/Local/Hopper");
        assert_eq!(p.built_folder_missing(&install), Some(built.clone()));
        std::fs::create_dir_all(&built).unwrap();
        assert_eq!(p.built_folder_missing(&install), None);
    }

    #[test]
    fn a_game_made_for_this_pc_keeps_this_pcs_own_folders() {
        let at = |t: &str| path_in(t, Path::new("/games/hopper"), None);
        assert_eq!(at("{home}/Hopper"), dirs::home_dir().unwrap().join("Hopper"));
        assert_eq!(at("{local}/Hopper"), dirs::data_local_dir().unwrap().join("Hopper"));
        assert_eq!(at("{config}/Hopper"), dirs::config_dir().unwrap().join("Hopper"));
        assert_eq!(at("{appdata}/Hopper"), app_data().unwrap().join("Hopper"));
        assert_eq!(at("{documents}/Hopper"), documents().unwrap().join("Hopper"));
    }

    #[test]
    fn the_launcher_reads_a_games_setup_file_for_the_build_thats_installed() {
        let d = folder("prefix-build", &["Hopper.exe"]);
        std::fs::write(d.join("recomplauncher.json"), r#"{ "format": 1, "prepare": { "program": ["Hopper.exe"] } }"#).unwrap();
        let user = Path::new("/launcher/pfx/drive_c/users/steamuser");
        let _u = crate::proton::TestUser::new(user);
        let read = |proton: bool, exe: &str| {
            let g = crate::library::Installed { path: d.clone(), proton, exe: Some(exe.into()), ..Default::default() };
            let p = find_for(&g, &serde_json::Value::Null).unwrap();
            (p.prefix_user, p.prepare.unwrap().prefix_user)
        };
        let on_linux = (!cfg!(windows)).then(|| user.to_path_buf());
        assert_eq!(read(true, "Hopper.exe"), (on_linux.clone(), on_linux));
        // Changed to the Linux build: Linux's own folders again.
        assert_eq!(read(false, "hopper"), (None, None));
        let _ = std::fs::remove_dir_all(&d);
    }
}
