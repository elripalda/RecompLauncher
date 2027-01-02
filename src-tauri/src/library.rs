//! What's installed and the launcher's settings, kept in library.json in the app's data folder.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// One file read whole, as it was then.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CheckFile {
    pub path: PathBuf,
    pub size: u64,
    /// Its modified time, in seconds.
    pub modified: i64,
}

impl CheckFile {
    /// The file as it is now: None when it can't be read.
    pub fn stamp(path: &Path) -> Option<Self> {
        let m = std::fs::metadata(path).ok()?;
        let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
        Some(CheckFile { path: path.to_path_buf(), size: m.len(), modified: t })
    }

    /// Whether `path` is this file, unchanged since.
    fn is(&self, path: &Path) -> bool {
        self.path == path && Self::stamp(path).is_some_and(|now| now.size == self.size && now.modified == self.modified)
    }
}

/// A copy read whole, with no errors: the files it was read from, as they were then, and the
/// CRC32 of their bytes, in order. A sheet is read through its data tracks, so those are the
/// files; any other copy is its one file.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct CopyCheck {
    /// Empty for a record from before they were kept: that copy is read once more.
    #[serde(default)]
    pub files: Vec<CheckFile>,
    pub crc32: String,
}

impl CopyCheck {
    /// Its checksum, when `files` (what the copy is read from, in order: a sheet's data tracks, or
    /// the file itself) are the files it read and none has changed since.
    pub fn still(&self, files: &[PathBuf]) -> Option<&str> {
        if files.is_empty() || files.len() != self.files.len() {
            return None;
        }
        self.files.iter().zip(files).all(|(was, now)| was.is(now)).then_some(self.crc32.as_str())
    }
}

/// Who sets a game up. Switching only changes this: what the player picked for each way (their
/// program, their copy) stays recorded, so switching back
/// finds it as it was.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SetupMode {
    /// The launcher, with Easy Setup (on games it can do; other games start as they come).
    #[default]
    Easy,
    /// The player (Skip Easy Setup): Play runs the release's program, or the one they picked.
    Own,
}

impl SetupMode {
    fn is_easy(&self) -> bool {
        *self == SetupMode::Easy
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Installed {
    pub id: String,
    pub name: String,
    /// The game a folder the player added is a recomp of, when the launcher could tell (its
    /// recomplauncher.json, or its README). Show Game Names uses it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub game: String,
    #[serde(default)]
    pub repo: String,
    /// The release's tag, which is what updates compare.
    pub tag: String,
    #[serde(default)]
    pub version: String,
    /// The game's folder.
    pub path: PathBuf,
    /// The program to start, relative to `path`.
    #[serde(default)]
    pub exe: Option<PathBuf>,
    #[serde(default)]
    pub asset: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub installed_at: u64,
    #[serde(default)]
    pub updated_at: u64,
    #[serde(default)]
    pub played_secs: u64,
    #[serde(default)]
    pub last_played: u64,
    /// The files the release put in the folder, relative. Everything else in it is the player's
    /// (saves, settings, mods, game files) and is what backups keep.
    #[serde(default)]
    pub files: Vec<PathBuf>,
    /// The player picked this version on purpose (an older one): no update nagging.
    #[serde(default)]
    pub pinned: bool,
    /// Each time it was played: [started, seconds]. The newest 500.
    #[serde(default)]
    pub sessions: Vec<[u64; 2]>,
    /// The release (its tag) the last Easy Setup that worked finished on. Empty: never set up.
    /// A game whose setup does something Play doesn't (a setup step, a disc to unpack) is set up
    /// while this is the installed `tag`; a new release builds it again. Picking other files
    /// clears it. One game of several keeps its own in `games`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub set_up: String,
    /// A build (a setup step, a disc unpacked) started and didn't finish: stopped, the launcher
    /// closed, or the PC went off partway. What it wrote over the last build may be half there,
    /// so the game builds again before it plays, even on the release `set_up` names. One game of
    /// several keeps its own in `games`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub build_cut: bool,
    /// Read once from a library saved before named inputs were the one way (format 3), to tell
    /// which games were set up then: see `SetupUpgrade`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgrade: Option<SetupUpgrade>,
    /// Brought into the Library from a folder where it already plays: its game files are there, so
    /// Easy Setup doesn't ask for the player's copy.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub files_in_place: bool,
    /// Who sets this game up.
    #[serde(default, skip_serializing_if = "SetupMode::is_easy")]
    pub mode: SetupMode,
    /// The files the player picked for Easy Setup, by input id: `game` for their copy of the game,
    /// `update` for its update, and the rest by the manifest's ids. Shared keys are kept apart.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub setup_inputs: BTreeMap<String, PathBuf>,
    /// The disc image a picked file was unpacked from (`extract`), by input id: the game reads the
    /// unpacked folder (in `setup_inputs`), so Free Up Space can offer the image. Kept once the image
    /// is gone: it says the folder is the launcher's work, which goes with the game.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub unpacked_from: BTreeMap<String, PathBuf>,
    /// The inputs whose picked files Free Up Space moved to the trash (their picks are forgotten):
    /// a setup step run again from what it kept goes on without them. Picked again, they're not.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub freed_inputs: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub input_staged: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub input_stamps: BTreeMap<String, String>,
    /// The paths of picked files as the launcher last wrote them into the game's settings files, by
    /// input id (Profile::input_written).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub input_written: BTreeMap<String, PathBuf>,
    /// A Windows build, started through Proton on Linux.
    #[serde(default)]
    pub proton: bool,
    /// Settings passed on the command line: setting id -> choice.
    #[serde(default)]
    pub picks: BTreeMap<String, usize>,
    /// Settings the player put on Match My Screen: they follow the monitor, written again before
    /// Play when its size changed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screen_fit: Vec<String>,
    /// The monitor's size ("3440x1440") when Match My Screen last wrote it: written again only when
    /// the monitor changes, so a size the player set in the game's own menu stays.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub screen_size: String,
    /// Sliders passed on the command line: setting id -> the value as written.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub slider_vals: BTreeMap<String, String>,
    /// Optional files the launcher fetches itself (NVIDIA DLSS) that the player turned off for this
    /// game in Easy Setup, by input id.
    #[serde(default, skip_serializing_if = "std::collections::BTreeSet::is_empty")]
    pub runtime_off: std::collections::BTreeSet<String>,
    /// The ticks the player set for its setup step's options (prepare.options), by option id.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub prepare_opts: BTreeMap<String, bool>,
    /// Its last download came from the RecompLauncher backup (its project was down).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub from_backup: bool,
    /// A recomp that carries several games: each one's play time and setup (games.rs), by game id.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub games: BTreeMap<String, crate::games::Played>,
    /// A game that comes in several editions (games.rs): the one the player plays, by the game's
    /// first entry. One at a time; picked on Easy Setup's first page or with Change Edition.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub editions: BTreeMap<String, String>,
    /// The player's own launch options, added after everything else.
    #[serde(default)]
    pub args: String,
    /// Install updates as soon as they're found.
    #[serde(default)]
    pub auto_update: bool,
    /// Build it again right after an automatic update to a new release, in the background, when
    /// nothing has to be asked (the launcher queues them, one at a time). Off: Play builds it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rebuild_after_update: bool,
    /// Install new versions of its mods as soon as the launcher finds them (its Mods tab), like
    /// `auto_update` for the game. The window runs them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub mods_auto: bool,
    /// A developer's own build, added from a folder on this PC: never updated, moved or deleted.
    #[serde(default)]
    pub local: bool,
    /// Its folder is one the launcher unpacked the player's AppImage into (plain.rs), so it's the
    /// launcher's own: uninstalling can delete it, even for a game the player added.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unpacked: bool,
    /// The player's AppImage it came from, by its name without the version
    /// (game-x86-64.appimage): a newer one they bring in updates it. Its path isn't kept.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub from_appimage: String,
    /// The plugin that put it in the Library (plugin_games.rs). None for every other game, and for
    /// one a plugin added before the launcher kept this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_by: Option<crate::plugin_games::AddedBy>,
    /// The look the game starts with (looks.rs), empty for the game's own picture.
    #[serde(default)]
    pub look: String,
    /// How strong it is, 0 to 100.
    #[serde(default)]
    pub look_amount: LookAmount,
    /// Cloud saves for this game, when the player switched them for it (its Manage tab). None:
    /// what they picked for every game (see `cloud_on`).
    #[serde(default)]
    pub cloud: Option<bool>,
    /// Where the player says the game saves (Saves, Change). Only used while neither its developer
    /// nor the catalog names a folder (saves::spots): a pick made before one was named is stale.
    #[serde(default)]
    pub save_place: Option<String>,
    /// The player's folder in place of the one its developer or the catalog names (Saves, Change
    /// on that folder), for a game they set up themselves. Its own field, not `save_place`: old
    /// stale picks there must not come back. Ignored while Easy Setup is on (saves::with_override).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save_override: Option<String>,
    /// More folders the player added (a launcher with several games, each saving in its own).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub more_save_places: Vec<String>,
    /// A picture the player picked for its cover (a copy in the launcher's covers folder).
    #[serde(default)]
    pub cover_file: Option<PathBuf>,
    /// The player's own picture behind the game's page (a wide one), in the launcher's covers folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hero_file: Option<PathBuf>,
    /// The player's own logo (a see-through picture over the background), in the covers folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_file: Option<PathBuf>,
    /// The player's own icon (square), in the covers folder: for shortcuts, Steam and the game's
    /// window while it runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_file: Option<PathBuf>,
    /// The player's own Grid picture (wide, 920x430, the game's title in it), in the covers folder:
    /// for wide tiles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_file: Option<PathBuf>,
    /// How the player framed each of their pictures, so Customize can open it again as it was:
    /// "cover" / "hero" / "logo" / "icon" / "grid" -> { src: the picture as it came, x, y, zoom }.
    #[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
    pub art_edit: serde_json::Map<String, serde_json::Value>,
    /// The launcher has looked at its program (repick.rs). Named for the setup programs it once
    /// looked for too; installs from before 0.75 Beta 8 get looked at on Play.
    #[serde(default)]
    pub setup_checked: bool,
    /// Which version of the launcher's rules picked `exe` (install::EXE_RULES); older picks are
    /// made again on the next Play. The player's own pick is never redone.
    #[serde(default)]
    pub exe_rules: u8,
    /// The version it had before its last update: what "go back" installs again when the update
    /// breaks it. Empty until it has been updated.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prev_tag: String,
    /// The catalog's copy of this release's own recomplauncher.json (and our profile, when one is
    /// pinned to this release), kept while the catalog is at this release: once a newer release is
    /// out, the catalog carries that one's, and this install still gets its own (profile::find_for).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_file: Option<serde_json::Value>,
    /// The one system whose build `release_file` is for ("windows" for one played through Proton);
    /// empty when it's good for every system's. Change Build can keep the release and change this.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub release_file_for: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ours_file: Option<serde_json::Value>,
    /// The files Easy Setup read whole, by input id, and what it read: Set Up Again with the same
    /// file, unchanged since, doesn't read it all again (a Switch 2 package is over 20 GB).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub input_checks: BTreeMap<String, CopyCheck>,
}

/// How a game was set up in a library from before format 3, kept until the launcher has read it
/// once with the game's profile (lib.rs, `upgrade_setups`): a setup current then is marked as set
/// up on the installed release, so nobody builds again just for this launcher. One that was due a
/// new build then gets no mark and builds on the next Play.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SetupUpgrade {
    /// It had named inputs set up (an old fingerprint was kept).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inputs_ready: bool,
    /// The `prepare.version` it was last built with.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prepare_version: String,
    /// One game of several whose own inputs were set up, by id.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub games_ready: Vec<String>,
}

impl Installed {
    /// Cloud saves on for this game: its own switch when it was set, otherwise what the player
    /// picked for every game (`ui.cloud_all`, asked once after signing in; not asked yet is off).
    /// Paired with `cloudOn` in ui/app.js, which shows it on the switches: change both together.
    pub fn cloud_on(&self, ui: &Value) -> bool {
        let every_game = ui.get("cloud_all").and_then(Value::as_bool).unwrap_or(false);
        self.cloud.unwrap_or(every_game)
    }

    /// The player sets this game up their own way (Skip Easy Setup). Only its own mode counts: the
    /// Settings switch is for new games, and a game installed under it took it as its mode then.
    pub fn player_sets_up(&self) -> bool {
        self.mode == SetupMode::Own
    }

    /// Its plugin says `no_reports`: nothing asks the player to report a problem with it.
    pub fn no_reports(&self) -> bool {
        self.added_by.as_ref().is_some_and(|by| by.no_reports)
    }

    /// What the player chose for this game and their time in it, with nothing of the release it's on:
    /// a game's update on Android starts from this. (On a PC, do_install in lib.rs keeps the same,
    /// and what only a PC has: the files picked, the setup done.)
    #[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
    pub fn choices(&self) -> Installed {
        Installed {
            played_secs: self.played_secs,
            last_played: self.last_played,
            sessions: self.sessions.clone(),
            games: self.games.clone(),
            editions: self.editions.clone(),
            mode: self.mode,
            picks: self.picks.clone(),
            screen_fit: self.screen_fit.clone(),
            screen_size: self.screen_size.clone(),
            slider_vals: self.slider_vals.clone(),
            args: self.args.clone(),
            auto_update: self.auto_update,
            rebuild_after_update: self.rebuild_after_update,
            mods_auto: self.mods_auto,
            look: self.look.clone(),
            look_amount: self.look_amount,
            cloud: self.cloud,
            save_place: self.save_place.clone(),
            save_override: self.save_override.clone(),
            more_save_places: self.more_save_places.clone(),
            cover_file: self.cover_file.clone(),
            hero_file: self.hero_file.clone(),
            logo_file: self.logo_file.clone(),
            icon_file: self.icon_file.clone(),
            grid_file: self.grid_file.clone(),
            art_edit: self.art_edit.clone(),
            ..Default::default()
        }
    }
}

/// How strong a game's look is, 0 to 100: half for a game whose player never moved it, however the
/// game came into the Library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct LookAmount(pub u8);

impl Default for LookAmount {
    fn default() -> LookAmount {
        LookAmount(50)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    /// Where new games go.
    pub library_dir: PathBuf,
    /// Settings → Networking: "off", "system" (or empty, the default) or "custom", with the custom
    /// address, its user, and its password sealed (secret::seal), never stored in the clear.
    #[serde(default)]
    pub proxy: String,
    #[serde(default)]
    pub proxy_url: String,
    #[serde(default)]
    pub proxy_user: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub proxy_pass: String,
    /// Settings → Networking, Hide the Site's Name: "" (Automatic), "always" or "never" (ech.rs).
    #[serde(default)]
    pub hide_name: String,
    #[serde(default)]
    pub hide_ai: bool,
    /// Look for updates when the launcher opens.
    #[serde(default = "yes")]
    pub check_updates: bool,
    /// Keep the downloaded zip after installing (off: deleted once it's unpacked).
    #[serde(default)]
    pub keep_downloads: bool,
    /// Anything else the window wants remembered (last tab, filters).
    #[serde(default)]
    pub ui: Value,
    /// Other library folders, on other drives. `library_dir` is the one new games go to by default.
    #[serde(default)]
    pub library_dirs: Vec<PathBuf>,
    /// Folders with the player's ROMs and game backups, looked through for games that have recomps.
    #[serde(default)]
    pub rom_dirs: Vec<PathBuf>,
    /// Asked where the first game should go yet?
    #[serde(default)]
    pub asked_location: bool,
    #[serde(default)]
    pub start_in_tv: bool,
    /// Windows notifications (launcher updates, developers the player follows, saved games that came out).
    #[serde(default = "yes")]
    pub notify: bool,
    /// Settings → New Recomps for Your Games: a notification when a new recomp comes out for a game
    /// in the player's ROM folders. Off by default, and only with `notify` on too.
    #[serde(default)]
    pub notify_owned: bool,
    /// Back up saves and settings before every update.
    #[serde(default = "yes")]
    pub backup_before_update: bool,
    /// A folder the player picked for the copies of their saves (none: the launcher's own).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub save_dir: Option<PathBuf>,
    /// A folder the player picked for screenshots (none: Pictures\RecompLauncher).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screenshots_dir: Option<PathBuf>,
    /// TV mode's size: "small", "medium" or "large" (empty: picked from the screen).
    #[serde(default)]
    pub tv_size: String,
    /// The monitor Big Picture mode opens on (empty or "auto": the main display).
    #[serde(default)]
    pub tv_monitor: String,
    /// TV mode's sounds.
    #[serde(default = "yes")]
    pub sounds: bool,
    /// How many times the "how to open the quick menu" tip has shown.
    #[serde(default)]
    pub menu_tips: u32,
    /// Show the game being played on Discord.
    #[serde(default = "yes")]
    pub discord: bool,
    /// The first-run setup has been gone through.
    #[serde(default)]
    pub setup_done: bool,
    /// Settings → Close to tray (called Run in background before; the field name never changed).
    #[serde(default)]
    pub close_to_tray: bool,
    /// Settings → Start with your PC. The system's own startup list is what counts: this follows
    /// it (see autostart.rs), and changes only through set_start_at_login.
    #[serde(default)]
    pub start_at_login: bool,
    /// Settings → Controllers: the left stick moves around the launcher as the d-pad does. Off,
    /// only the d-pad does (for players whose stick drifts, or who move a mouse with it).
    #[serde(default = "yes")]
    pub pad_stick: bool,
    /// Settings → Controllers: the controller moves around the desktop view too. Off, the desktop
    /// view leaves the controller alone (for players who use it as a mouse, where its buttons would
    /// also press things in the launcher); holding Menu still opens Big Picture mode. Its switch,
    /// Controller as a Mouse, shows the opposite: on when this is false.
    #[serde(default = "yes")]
    pub pad_desktop: bool,
    /// On Linux: recomps with only a Windows version install that and play through Proton.
    #[serde(default)]
    pub proton: bool,
    /// Proton was turned on for the player once, when the launcher found it (Beta 6). After that
    /// it stays however they set it.
    #[serde(default)]
    pub proton_auto: bool,
    /// The "still running by the clock" notification has shown once.
    #[serde(default)]
    pub tray_told: bool,
    /// Send usage and diagnostics to recomplauncher.com (usage.rs). Off until the player says yes.
    #[serde(default)]
    pub share_usage: bool,
    /// Anonymous usage stats for recomplauncher.com's dashboard (ping.rs). Off until the player says yes.
    #[serde(default)]
    pub share_stats: bool,
    /// The player has been asked about both (first-run setup, or once after updating). Nothing is
    /// sent before that, whatever the two switches say.
    #[serde(default)]
    pub data_asked: bool,
    /// The quick menu over games (holding View, Ctrl+F12). Off: the launcher leaves controllers
    /// and the keyboard alone while a game runs.
    #[serde(default = "yes")]
    pub quick_menu: bool,
    /// Minimize the launcher while a game runs. Not set: on for handhelds, off otherwise.
    #[serde(default)]
    pub minimize_playing: Option<bool>,
    /// Still pictures instead of moving ones, and no catalog refresh during games. Not set: on for
    /// handhelds, off otherwise.
    #[serde(default)]
    pub lighter: Option<bool>,
    /// Linux: how the launcher's window is drawn. "fast" (the graphics card's quickest way),
    /// "safe" (the way that works everywhere) or empty (picked for this PC). Read at start.
    #[serde(default)]
    pub linux_graphics: String,
    /// Settings → Keep Steam in Sync: every installed game that's ready to play is in Steam, in a
    /// RecompLauncher collection, and leaves it when uninstalled (steam_sync.rs).
    #[serde(default)]
    pub steam_sync: bool,
    /// Settings → Auto-Install: once an Easy Setup game finishes downloading, its setup opens
    /// straight away. Off: it waits for Easy Setup on its page.
    #[serde(default = "yes")]
    pub auto_install: bool,
    /// Settings → Update All Games Automatically: every installed game takes its new release as
    /// soon as the launcher finds it, like each game's own Update automatically. Off by default,
    /// so nobody's games start updating by themselves after the launcher updates.
    #[serde(default)]
    pub auto_update_all: bool,
    /// Settings → Update Every Game's Mods Automatically: each game's mods take a new version as
    /// soon as the launcher finds it, like each game's own switch in its Mods tab. A game turned off
    /// there while this is on is on the window's list `ui.mods_auto_skip`. Off by default.
    #[serde(default)]
    pub mods_auto_all: bool,
    /// Settings → Build All Games Again After Updates: a new release that has to be built again builds
    /// right after it downloads, like each game's own Build Again After Updates. A game turned off
    /// there while this is on is on the window's list `ui.rebuild_after_update_skip`. Off by default.
    #[serde(default)]
    pub rebuild_after_update_all: bool,
    /// Settings → Plugins → Update Plugins Automatically: a plugin takes a new version from the signed
    /// list on its own, unless it asks to do more (get_plugins.rs). Off by default.
    #[serde(default)]
    pub plugins_auto: bool,
}

fn yes() -> bool {
    true
}

pub fn default_library_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        // A short path near the top of the drive: some games break in long or OneDrive-synced paths.
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
        PathBuf::from(format!("{drive}\\Recomp Library"))
    } else {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join("Games/Recomp Library")
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            library_dir: default_library_dir(),
            proxy: String::new(),
            proxy_url: String::new(),
            proxy_user: String::new(),
            proxy_pass: String::new(),
            hide_name: String::new(),
            hide_ai: false,
            check_updates: true,
            keep_downloads: false,
            ui: Value::Null,
            library_dirs: vec![],
            rom_dirs: vec![],
            asked_location: false,
            start_in_tv: false,
            setup_done: false,
            close_to_tray: false,
            start_at_login: false,
            pad_stick: true,
            pad_desktop: true,
            proton: false,
            proton_auto: false,
            tray_told: false,
            share_usage: false,
            share_stats: false,
            data_asked: false,
            notify: true,
            notify_owned: false,
            backup_before_update: true,
            save_dir: None,
            screenshots_dir: None,
            tv_size: String::new(),
            tv_monitor: String::new(),
            sounds: true,
            menu_tips: 0,
            discord: true,
            quick_menu: true,
            minimize_playing: None,
            lighter: None,
            linux_graphics: String::new(),
            steam_sync: false,
            auto_install: true,
            auto_update_all: false,
            mods_auto_all: false,
            rebuild_after_update_all: false,
            plugins_auto: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Library {
    /// The file's format (`library_convert::FORMAT`): an older one is converted when it's read.
    #[serde(default)]
    pub format: u32,
    /// library.json was there but couldn't be read or moved aside: this library is empty only
    /// because of that, so it's never saved over the player's real one.
    #[serde(skip)]
    pub(crate) unread: bool,
    /// Where an unreadable library.json was moved this start (library.unreadable-<date>.json), so
    /// the window can tell the player.
    #[serde(skip)]
    pub(crate) set_aside_to: Option<PathBuf>,
    /// Old ids retained for Steam and desktop shortcuts after correcting a project match.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub project_aliases: BTreeMap<String, String>,
    #[serde(default)]
    pub installed: BTreeMap<String, Installed>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) removed_play_history: BTreeMap<String, PlayHistory>,
    /// Which account owns the playtime loaded in `installed` and `removed_play_history` ("" when
    /// signed out). None on a library saved before accounts kept their own playtime.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) play_owner: Option<String>,
    /// This account's 32-hex PC id for recomplauncher.com playtime rows.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) active_play_id: String,
    /// Inactive accounts' playtime snapshots, keyed by account uid (or "" for signed out).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) play_accounts: BTreeMap<String, AccountPlayStore>,
    #[serde(default)]
    pub settings: Settings,
    /// What the last ROM scan found.
    #[serde(default)]
    pub roms: Vec<crate::roms::RomFile>,
    /// Catalog ids already seen, so a new recomp can be told apart.
    #[serde(default)]
    pub seen_apps: Vec<String>,
    /// For recomps by developers the player follows: the version last seen, to tell a new one apart.
    #[serde(default)]
    pub seen_versions: BTreeMap<String, String>,
    /// Coming Soon recomps in the last catalog, so a saved one that came out can be told apart.
    #[serde(default)]
    pub seen_soon: Vec<String>,
    /// Mods the launcher put in, by game id.
    #[serde(default)]
    pub mods: BTreeMap<String, Vec<crate::mods::ModRec>>,
    /// The player's own pictures for games that aren't installed (Customize from Discover or the
    /// Library first, or kept when a game is uninstalled): put on the game when it's installed.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub arts: BTreeMap<String, ArtSet>,
    /// The shortcuts the launcher made on the desktop and in the app menu (the Start menu on
    /// Windows), by game id (one game of several by its full id). Uninstalling takes away these
    /// and no others: a game's own installer makes shortcuts too, and those stay the player's.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub shortcuts: BTreeMap<String, Vec<crate::shortcuts::Made>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub(crate) struct PlayHistory {
    #[serde(flatten)]
    recomp: crate::games::Played,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    games: BTreeMap<String, crate::games::Played>,
}

impl PlayHistory {
    fn of_installed(g: &Installed) -> Self {
        let mut history = PlayHistory::default();
        history.recomp.played_secs = g.played_secs;
        history.recomp.last_played = g.last_played;
        history.recomp.sessions = g.sessions.clone();
        for (sub, played) in &g.games {
            let mut played = played.clone();
            played.set_up.clear();
            played.build_cut = false;
            if played != crate::games::Played::default() {
                history.games.insert(sub.clone(), played);
            }
        }
        history
    }

    fn absorb(&mut self, other: PlayHistory) {
        self.recomp.absorb(other.recomp);
        for (sub, played) in other.games {
            self.games.entry(sub).or_default().absorb(played);
        }
    }
}

/// One account's playtime parked while another account (or nobody) is signed in on this PC.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub(crate) struct AccountPlayStore {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) play_id: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) installed: BTreeMap<String, PlayHistory>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) removed: BTreeMap<String, PlayHistory>,
}

impl AccountPlayStore {
    fn is_empty(&self) -> bool {
        self.play_id.is_empty() && self.installed.is_empty() && self.removed.is_empty()
    }
}

/// One game's time on this PC as the website keeps it: seconds played here, ever, and when last;
/// for its play time card, the sessions this PC kept and the longest of them, and the recent ones
/// ([start, secs]) for this week, this month and the bars. Only recent ones go: older sessions
/// would only make each send bigger, as the card shows nothing of them but count and longest.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct PlayEntry {
    pub game: String,
    pub secs: u64,
    pub last: u64,
    pub count: u64,
    pub longest: u64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub recent: Vec<[u64; 2]>,
}

/// How far back a play time card looks: a month, plus a day for time zones.
pub const PLAY_RECENT_SECS: u64 = 31 * 86400;

/// A game that isn't the website's: a developer's own build ("local-…", "own-…") or an app the player
/// added from their phone, whose id is that app's package name. The website is told nothing about
/// them: no play time and no usage.
pub(crate) fn players_own(id: &str) -> bool {
    ["local-", "own-", ANDROID_OWN].iter().any(|start| id.starts_with(start))
}

/// `since`: the oldest session start that still counts as recent.
fn entry(game: String, p: &crate::games::Played, since: u64) -> Option<PlayEntry> {
    if p.played_secs == 0 {
        return None;
    }
    let longest = p.sessions.iter().map(|s| s[1]).max().unwrap_or(0);
    let recent = p.sessions.iter().filter(|s| s[0] >= since).copied().collect();
    let count = p.sessions.len() as u64;
    Some(PlayEntry { game, secs: p.played_secs, last: p.last_played, count, longest, recent })
}

impl Library {
    /// Every game's time on this PC, for the account: installed games and what's kept from
    /// uninstalled ones. A recomp with several games also sends each game as "recomp--game".
    /// `only`: just those ids (a recomp's id brings its games along). Sessions that started
    /// before `since` count toward count and longest but aren't sent themselves.
    pub fn play_entries(&self, only: Option<&[String]>, since: u64) -> Vec<PlayEntry> {
        let wanted = |id: &str| only.is_none_or(|ids| ids.iter().any(|w| w == id));
        let mut out = Vec::new();
        for (id, g) in &self.installed {
            if g.local || players_own(id) || !wanted(id) {
                continue;
            }
            let recomp = crate::games::Played { played_secs: g.played_secs, last_played: g.last_played, sessions: g.sessions.clone(), ..Default::default() };
            out.extend(entry(id.clone(), &recomp, since));
            for (sub, p) in &g.games {
                out.extend(entry(crate::games::full(id, sub), p, since));
            }
        }
        for (id, h) in &self.removed_play_history {
            if players_own(id) || !wanted(id) || self.installed.contains_key(id) {
                continue;
            }
            out.extend(entry(id.clone(), &h.recomp, since));
            for (sub, p) in &h.games {
                out.extend(entry(crate::games::full(id, sub), p, since));
            }
        }
        out
    }

    /// A project's new id takes over the play history kept for its old one (active and parked),
    /// so a renamed project's time isn't left behind under an id nothing uses any more.
    pub(crate) fn move_play_history(&mut self, old: &str, new: &str) {
        if let Some(history) = self.removed_play_history.remove(old) {
            self.removed_play_history.entry(new.to_string()).or_default().absorb(history);
        }
        for store in self.play_accounts.values_mut() {
            if let Some(history) = store.installed.remove(old) {
                store.installed.entry(new.to_string()).or_default().absorb(history);
            }
            if let Some(history) = store.removed.remove(old) {
                store.removed.entry(new.to_string()).or_default().absorb(history);
            }
        }
    }

    /// Records a finished session for the account (`owner`) that started the game.
    /// Writes into the live installed record if `owner` is still active, otherwise into its
    /// parked history so switching accounts mid-game never credits the wrong account.
    pub fn record_session_for(&mut self, owner: &str, id: &str, sub: Option<&str>, started: u64, secs: u64, at: u64) {
        if self.play_owner.as_deref().unwrap_or("") == owner {
            if let Some(g) = self.installed.get_mut(id) {
                crate::record_session(g, sub, started, secs, at);
            }
            return;
        }
        let store = self.play_accounts.entry(owner.to_string()).or_default();
        let target = if self.installed.contains_key(id) {
            store.installed.entry(id.to_string()).or_default()
        } else {
            store.removed.entry(id.to_string()).or_default()
        };
        target.recomp.add(started, secs, at);
        if let Some(sub) = sub {
            target.games.entry(sub.to_string()).or_default().add(started, secs, at);
        }
    }

    /// Copies the live installed record's playtime onto `rec` (preserving `rec`'s setup state),
    /// or clears `rec`'s stale snapshot when the game is no longer installed right now.
    pub fn apply_live_playtime(&self, id: &str, rec: &mut Installed) {
        clear_installed_play(rec);
        let Some(live) = self.installed.get(id) else { return };
        rec.played_secs = live.played_secs;
        rec.last_played = live.last_played;
        rec.sessions = live.sessions.clone();
        for (sub, lp) in &live.games {
            let entry = rec.games.entry(sub.clone()).or_default();
            entry.played_secs = lp.played_secs;
            entry.last_played = lp.last_played;
            entry.sessions = lp.sessions.clone();
        }
    }

    /// Keeps each account's local playtime and server `play_id` apart on a shared PC.
    /// Existing pre-upgrade playtime goes to `ui.play_synced` when present (so nothing counts
    /// twice on the server), otherwise to the first signed-in account. Returns true if changed.
    pub fn sync_play_account(&mut self, uid: &str, legacy_play_id: &str, make_id: impl FnOnce() -> String) -> bool {
        let mut changed = false;
        if self.play_owner.is_none() {
            let legacy_owner = self.settings.ui.get("play_synced").and_then(Value::as_str).unwrap_or("");
            let owner = if !legacy_owner.is_empty() { legacy_owner } else { uid };
            self.play_owner = Some(owner.to_string());
            // Prefer the parked store's play_id so recovered hours aren't pushed under a different PC row.
            if let Some(parked) = self.play_accounts.remove(owner) {
                if self.active_play_id.is_empty() && !parked.play_id.is_empty() {
                    self.active_play_id = parked.play_id;
                }
                for (id, history) in parked.installed.into_iter().chain(parked.removed) {
                    if let Some(g) = self.installed.get_mut(&id) {
                        add_play_history(g, history);
                    } else {
                        self.removed_play_history.entry(id).or_default().absorb(history);
                    }
                }
            }
            if self.active_play_id.is_empty() && !legacy_play_id.is_empty() {
                self.active_play_id = legacy_play_id.to_string();
            }
            changed = true;
        }
        let cur = self.play_owner.clone().unwrap_or_default();
        if cur == uid {
            if !uid.is_empty() && self.active_play_id.is_empty() {
                self.active_play_id = if !legacy_play_id.is_empty() { legacy_play_id.to_string() } else { make_id() };
                changed = true;
            }
            return changed;
        }
        // First account ever signed in on this PC inherits playtime recorded while signed out.
        if cur.is_empty() && !uid.is_empty() && self.play_accounts.is_empty() {
            self.play_owner = Some(uid.to_string());
            if self.active_play_id.is_empty() {
                self.active_play_id = if !legacy_play_id.is_empty() { legacy_play_id.to_string() } else { make_id() };
            }
            return true;
        }
        let mut parked = AccountPlayStore {
            play_id: std::mem::take(&mut self.active_play_id),
            removed: std::mem::take(&mut self.removed_play_history),
            ..Default::default()
        };
        for (id, g) in self.installed.iter_mut() {
            let history = PlayHistory::of_installed(g);
            if history != PlayHistory::default() {
                parked.installed.insert(id.clone(), history);
            }
            clear_installed_play(g);
        }
        if parked.is_empty() {
            self.play_accounts.remove(&cur);
        } else {
            self.play_accounts.insert(cur, parked);
        }
        let next = self.play_accounts.remove(uid).unwrap_or_default();
        self.removed_play_history.clear();
        for (id, history) in next.installed.into_iter().chain(next.removed) {
            if let Some(g) = self.installed.get_mut(&id) {
                add_play_history(g, history);
            } else {
                // Game isn't installed right now: keep its time in removed history.
                self.removed_play_history.entry(id).or_default().absorb(history);
            }
        }
        self.active_play_id = if !next.play_id.is_empty() {
            next.play_id
        } else if !uid.is_empty() {
            make_id()
        } else {
            String::new()
        };
        self.play_owner = Some(uid.to_string());
        true
    }

    /// The launcher just made these shortcuts for a game. One it made for another game before, at
    /// the same place, is this game's now: with Show Game Names on, the versions of one game make
    /// shortcuts of the same name, and the newer one is written over the older one.
    pub fn note_shortcuts(&mut self, id: &str, made: &[crate::shortcuts::Made]) {
        for list in self.shortcuts.values_mut() {
            list.retain(|m| !made.iter().any(|n| crate::shortcuts::same_file(&n.file, &m.file)));
        }
        self.shortcuts.retain(|_, list| !list.is_empty());
        self.shortcuts.entry(id.to_string()).or_default().extend(made.iter().cloned());
    }

    /// The ids a game's shortcuts are kept under: its own, and its games' full ids.
    fn shortcut_ids(&self, id: &str) -> Vec<String> {
        let of_it = |k: &str| k == id || crate::games::split(k).is_some_and(|(r, _)| r == id);
        self.shortcuts.keys().filter(|k| of_it(k)).cloned().collect()
    }

    /// The shortcuts to move when switching completely from `id` to another version. None when
    /// the launcher also made shortcuts for its games (one of several): those have no game of the
    /// other version to start, and uninstalling would take them away unmoved.
    pub fn shortcuts_to_move(&self, id: &str) -> Option<Vec<crate::shortcuts::Made>> {
        if self.shortcut_ids(id).iter().any(|k| k != id) {
            return None;
        }
        Some(self.shortcuts.get(id).cloned().unwrap_or_default())
    }

    /// Shortcuts moved from one version to another: the new ones are the new version's, and old
    /// ones that couldn't be deleted (`left`) stay the old version's, so uninstalling it tries
    /// again. -> whether every old one went.
    pub fn note_moved_shortcuts(&mut self, from: &str, to: &str, new: &[crate::shortcuts::Made], left: &[crate::shortcuts::Made]) -> bool {
        self.shortcuts.remove(from);
        self.note_shortcuts(to, new);
        if left.is_empty() {
            return true;
        }
        self.note_shortcuts(from, left);
        false
    }

    /// The shortcuts the launcher made for a game and for each of its games, no longer kept.
    pub fn take_shortcuts(&mut self, id: &str) -> Vec<crate::shortcuts::Made> {
        self.shortcut_ids(id).iter().flat_map(|k| self.shortcuts.remove(k).unwrap_or_default()).collect()
    }

    /// A project's new id takes over the shortcuts made under its old one (and its games'), so
    /// uninstalling it still takes them away.
    pub(crate) fn move_shortcut_records(&mut self, old: &str, new: &str) {
        for id in self.shortcut_ids(old) {
            let Some(list) = self.shortcuts.remove(&id) else { continue };
            let game = crate::games::split(&id).filter(|_| id != old).map(|(_, game)| game.to_string());
            let moved = game.map(|g| crate::games::full(new, &g)).unwrap_or_else(|| new.to_string());
            self.shortcuts.entry(moved).or_default().extend(list);
        }
    }

    /// Forgets this PC's play time for an installed game (issue #487: some setups start the game
    /// and count as play). A recomp's id clears it and all its games; one game of several clears
    /// that game and takes its time off the recomp's, so the two still add up.
    /// -> the ids the website keeps this PC's time under, to clear there too. None: not installed.
    pub fn reset_play(&mut self, id: &str) -> Option<Vec<String>> {
        if let Some(g) = self.installed.get_mut(id) {
            let mut ids = vec![id.to_string()];
            ids.extend(g.games.keys().map(|sub| crate::games::full(id, sub)));
            g.played_secs = 0;
            g.last_played = 0;
            g.sessions.clear();
            for p in g.games.values_mut() {
                clear_played(p);
            }
            return Some(ids);
        }
        let (rid, sub) = crate::games::split(id)?;
        let g = self.installed.get_mut(rid)?;
        let p = g.games.get_mut(sub)?;
        g.played_secs = g.played_secs.saturating_sub(p.played_secs);
        // Each of its sessions was counted on the recomp too, as the same [start, secs].
        for s in &p.sessions {
            if let Some(i) = g.sessions.iter().position(|x| x == s) {
                g.sessions.remove(i);
            }
        }
        if let Some(end) = g.sessions.iter().map(|s| s[0] + s[1]).max() {
            g.last_played = end;
        }
        if g.played_secs == 0 {
            g.last_played = 0;
        }
        clear_played(p);
        Some(vec![id.to_string(), rid.to_string()])
    }
}

/// No time and no sessions; its setup stays as it is.
fn clear_played(p: &mut crate::games::Played) {
    p.played_secs = 0;
    p.last_played = 0;
    p.sessions.clear();
}

/// Clears play time on an installed game and its sub-games while keeping setup state.
fn clear_installed_play(g: &mut Installed) {
    g.played_secs = 0;
    g.last_played = 0;
    g.sessions.clear();
    for p in g.games.values_mut() {
        clear_played(p);
    }
}

/// A game's own pictures without the game: what Customize keeps for it.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
pub struct ArtSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_file: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hero_file: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_file: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_file: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_file: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
    pub art_edit: serde_json::Map<String, serde_json::Value>,
}

impl ArtSet {
    pub fn is_empty(&self) -> bool {
        self.cover_file.is_none() && self.hero_file.is_none() && self.logo_file.is_none() && self.icon_file.is_none() && self.grid_file.is_none() && self.art_edit.is_empty()
    }
    /// A game's pictures, to keep when it leaves the Library.
    pub fn of(g: &Installed) -> ArtSet {
        ArtSet { cover_file: g.cover_file.clone(), hero_file: g.hero_file.clone(), logo_file: g.logo_file.clone(), icon_file: g.icon_file.clone(), grid_file: g.grid_file.clone(), art_edit: g.art_edit.clone() }
    }
    /// Put on a game being installed, where it has none of its own.
    pub fn onto(self, g: &mut Installed) {
        g.cover_file = g.cover_file.take().or(self.cover_file);
        g.hero_file = g.hero_file.take().or(self.hero_file);
        g.logo_file = g.logo_file.take().or(self.logo_file);
        g.icon_file = g.icon_file.take().or(self.icon_file);
        g.grid_file = g.grid_file.take().or(self.grid_file);
        for (k, v) in self.art_edit {
            g.art_edit.entry(k).or_insert(v);
        }
    }
}

/// Play history kept from an uninstall, added to an installed game's own time.
fn add_play_history(g: &mut Installed, history: PlayHistory) {
    let mut recomp = crate::games::Played { played_secs: g.played_secs, last_played: g.last_played, sessions: std::mem::take(&mut g.sessions), ..Default::default() };
    recomp.absorb(history.recomp);
    g.played_secs = recomp.played_secs;
    g.last_played = recomp.last_played;
    g.sessions = recomp.sessions;
    for (sub, played) in history.games {
        g.games.entry(sub).or_default().absorb(played);
    }
}

/// The start of the id an app the player added from the phone's own apps has in the Library
/// (`android:<package>`): it isn't in the website's list, so it's opened by that package.
pub const ANDROID_OWN: &str = "android:";

/// A game of the Library that's an Android app, and which install of it: when (`updated_at`) and from
/// which file (`asset`) its record says. The time alone counts in seconds, and a game only found on
/// the device can be installed by the launcher in that same second: it has no file until then.
#[cfg(any(target_os = "android", test))]
#[derive(Debug, Clone, PartialEq)]
pub struct AndroidGame {
    pub id: String,
    pub pkg: String,
    updated_at: u64,
    asset: String,
}

#[cfg(any(target_os = "android", test))]
impl Library {
    /// The Library's Android games: those on the website's list (`listed`: package and id of each
    /// one there), and the apps the player added themselves.
    pub fn android_games<'a>(&self, listed: impl Iterator<Item = (&'a str, &'a str)>) -> Vec<AndroidGame> {
        let own = self.installed.keys().filter_map(|id| Some((id.strip_prefix(ANDROID_OWN)?, id.as_str())));
        let game = |(pkg, id): (&str, &str)| self.installed.get(id).map(|g| AndroidGame { id: id.into(), pkg: pkg.into(), updated_at: g.updated_at, asset: g.asset.clone() });
        listed.filter_map(game).chain(own.filter_map(game)).collect()
    }

    /// Takes the games that were uninstalled outside the launcher out of the Library, and gives them
    /// back. `asked`: its Android games from before Android was asked what's installed (`on_device`).
    /// That answer is old by now, since finding the games' save doors comes after it: a game that
    /// finished installing in between, for the first time or again, is missing from it but not gone
    /// (#1366). So one only goes when it's still the install that was asked about, and stays while
    /// it's `installing`.
    pub fn forget_uninstalled(&mut self, asked: &[AndroidGame], on_device: &std::collections::HashMap<String, i64>, installing: impl Fn(&str) -> bool) -> Vec<Installed> {
        let mut gone = vec![];
        for a in asked {
            let same = self.installed.get(&a.id).is_some_and(|g| g.updated_at == a.updated_at && g.asset == a.asset);
            if !same || on_device.contains_key(&a.pkg) || installing(&a.id) {
                continue;
            }
            gone.extend(self.forget(&a.id));
        }
        gone
    }
}

impl Library {
    pub fn resolve_project_id(&self, id: &str) -> String {
        if self.installed.contains_key(id) { return id.to_string(); }
        self.project_aliases.get(id).filter(|new| self.installed.contains_key(*new)).cloned().unwrap_or_else(|| id.to_string())
    }

    /// A game into the Library: restore its pictures and play history.
    pub fn put(&mut self, id: &str, mut g: Installed) {
        if let Some(a) = self.arts.remove(id) {
            a.onto(&mut g);
        }
        // Added to, not replaced: a record that already has time (a rename, a backup) keeps it.
        if let Some(history) = self.removed_play_history.remove(id) {
            add_play_history(&mut g, history);
        }
        g.exe = g.exe.map(|e| unix_path(&g.path, e));
        self.installed.insert(id.to_string(), g);
    }

    /// The play history kept for `from` (uninstalled) counts for `to` (installed) from now on:
    /// switching completely to another version of a game. Moves parked accounts' histories too, so
    /// switching versions while another account is signed in keeps their hours on `to`.
    /// -> whether there was any.
    pub fn take_play_history(&mut self, from: &str, to: &str) -> bool {
        if !self.installed.contains_key(to) {
            return false;
        }
        let mut moved = false;
        if let Some(history) = self.removed_play_history.remove(from) {
            if let Some(g) = self.installed.get_mut(to) {
                add_play_history(g, history);
                moved = true;
            }
        }
        for store in self.play_accounts.values_mut() {
            if let Some(history) = store.installed.remove(from) {
                store.installed.entry(to.to_string()).or_default().absorb(history);
                moved = true;
            }
            if let Some(history) = store.removed.remove(from) {
                store.installed.entry(to.to_string()).or_default().absorb(history);
                moved = true;
            }
        }
        moved
    }

    /// A game out of the Library: keep its pictures and play history.
    pub fn forget(&mut self, id: &str) -> Option<Installed> {
        let g = self.installed.remove(id)?;
        // Installed again, it goes by Settings again.
        for list in OFF_FOR_ONE_GAME {
            drop_from_list(&mut self.settings.ui, list, id);
        }
        drop_switches(&mut self.settings.ui, id);
        let a = ArtSet::of(&g);
        if !a.is_empty() {
            self.arts.insert(id.to_string(), a);
        }
        let history = PlayHistory::of_installed(&g);
        if history != PlayHistory::default() {
            self.removed_play_history.insert(id.to_string(), history);
        }
        Some(g)
    }
}

/// A switch waiting to happen (`ui.switch_completely`: {new id: old id}) ends when either version
/// leaves the Library: the player said Switch Completely about that install of the old one, and a
/// version installed again later is asked about again.
fn drop_switches(ui: &mut Value, id: &str) {
    let Some(all) = ui.get_mut("switch_completely").and_then(Value::as_object_mut) else { return };
    all.retain(|new, old| new != id && old.as_str() != Some(id));
}

/// The window's lists of games the player turned one thing off for while Settings has it on for
/// every game: updates by themselves, mod updates by themselves, and builds after an update.
const OFF_FOR_ONE_GAME: [&str; 3] = ["auto_update_skip", "mods_auto_skip", "rebuild_after_update_skip"];

/// Take `id` off the window's list `ui[list]`, when it's there.
fn drop_from_list(ui: &mut Value, list: &str, id: &str) {
    let Some(a) = ui.get_mut(list).and_then(Value::as_array_mut) else { return };
    a.retain(|x| x.as_str() != Some(id));
}

impl Settings {
    /// Every library folder, the default one first.
    pub fn all_libraries(&self) -> Vec<PathBuf> {
        let mut out = vec![self.library_dir.clone()];
        for d in &self.library_dirs {
            if !out.iter().any(|known| same_path(known, d)) {
                out.push(d.clone());
            }
        }
        out
    }
}

/// The same folder, however it's written: a trailing slash doesn't matter, nor does letter case but
/// on Linux, where Recomps and recomps are two folders. A backslash stands between folders on Windows
/// only; elsewhere it's a letter of a name.
pub fn same_path(a: &Path, b: &Path) -> bool {
    let sep = |s: &str| if cfg!(windows) { s.replace('\\', "/") } else { s.to_string() };
    let n = |x: &Path| sep(&x.to_string_lossy()).trim_end_matches('/').to_string();
    let (a, b) = (n(a), n(b));
    a == b || (!cfg!(target_os = "linux") && a.to_lowercase() == b.to_lowercase())
}

/// The player's library folders (Settings → Library), kept here so every place that decides where a
/// game's backups go reads the same list without a lock on the whole library.
static LIBRARIES: std::sync::RwLock<Vec<PathBuf>> = std::sync::RwLock::new(Vec::new());

pub fn set_libraries(libs: Vec<PathBuf>) {
    *LIBRARIES.write().unwrap() = libs;
}

pub fn libraries() -> Vec<PathBuf> {
    LIBRARIES.read().unwrap().clone()
}

/// Tests add their own library: each one's is a folder of its own, so they never clash.
#[cfg(test)]
pub fn add_library_for_tests(lib: &Path) {
    LIBRARIES.write().unwrap().push(lib.to_path_buf());
}

/// The folder beside the games in a library that keeps the player's own copies of games: they're moved
/// there before a game's folder is deleted.
pub const GAME_COPIES: &str = "Game Copies";

/// A game's folder right inside one of the player's libraries, where the launcher made it.
pub fn in_library(game: &Path) -> bool {
    let Some(parent) = game.parent() else { return false };
    LIBRARIES.read().unwrap().iter().any(|l| same_path(l, parent))
}

/// A folder that holds more than one thing of the player's: a drive, their home folder, Downloads,
/// Desktop, Documents and the like, a library itself, or the player's copies of games kept in one.
/// Never taken as one game's folder, so never moved or deleted as one.
pub fn shared_folder(p: &Path, libs: &[PathBuf]) -> bool {
    if p.parent().is_none() || p.components().count() <= 2 {
        return true;
    }
    let known = [dirs::home_dir(), dirs::download_dir(), dirs::desktop_dir(), dirs::document_dir(), dirs::data_local_dir(), dirs::data_dir(), dirs::config_dir(),
        dirs::picture_dir(), dirs::video_dir(), dirs::audio_dir(), dirs::public_dir()];
    let copies = libs.iter().any(|l| same_path(&l.join(GAME_COPIES), p));
    copies || known.iter().flatten().chain(libs.iter()).any(|k| same_path(k, p))
}

impl Library {
    /// Programs written the Windows way (issn-windows\\Game.exe) on Linux or a Mac: their path
    /// the way this system reads it.
    fn tidy_paths(&mut self) {
        for g in self.installed.values_mut() {
            let base = g.path.clone();
            g.exe = g.exe.take().map(|e| unix_path(&base, e));
        }
    }

    pub fn load(dir: &Path) -> Library {
        let p = dir.join("library.json");
        let mut converted = false;
        let mut just_broke: Option<PathBuf> = None;
        let mut l = match read_library_file(&p) {
            Ok(b) => match serde_json::from_slice::<Value>(&b) {
                Ok(mut v) => {
                    converted = crate::library_convert::to_current(&mut v);
                    match serde_json::from_value::<Library>(v.clone()) {
                        Ok(l) => l,
                        Err(_) => {
                            // A file this launcher can't read whole: everything in it that it can
                            // read is kept (each game on its own), and the file itself is kept for
                            // a look later.
                            just_broke = set_aside(&p, &dir.join("library.broken.json"));
                            Library::lenient(&v)
                        }
                    }
                }
                Err(_) => {
                    set_aside(&p, &dir.join("library.broken.json"));
                    Library::default()
                }
            },
            // Not there: maybe set aside by an earlier read in this same run (the launcher reads its
            // library more than once as it starts), and the window still has to hear about it.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Library { set_aside_to: set_aside_this_run(dir), ..Library::default() },
            Err(e) => {
                // There, but it can't be read (its permissions, a cloud copy that won't download,
                // another program holding it): moved aside under a dated name and brought back
                // below once it reads. Where it can't even be moved, the empty library this
                // starts with is never saved over it.
                let aside = dir.join(format!("library.unreadable-{}.json", chrono::Local::now().format("%Y-%m-%d-%H%M%S")));
                let moved = set_aside(&p, &aside);
                match &moved {
                    Some(to) => {
                        crate::trail::note(format!("library.json couldn't be read ({e}); set aside as {}", to.display()));
                        *SET_ASIDE_THIS_RUN.lock().unwrap() = Some((dir.to_path_buf(), to.clone()));
                    }
                    None => crate::trail::note(format!("library.json couldn't be read ({e}) or moved aside; it's left as it is and not saved over")),
                }
                Library { unread: moved.is_none(), set_aside_to: moved, ..Library::default() }
            }
        };
        l.format = crate::library_convert::FORMAT;
        // A phone has no home folder to put the library in: it goes in the launcher's own folder.
        if cfg!(target_os = "android") && !l.settings.library_dir.is_absolute() {
            l.settings.library_dir = dir.join("Library");
        }
        if converted {
            let _ = l.save(dir);
        }
        // A library set aside as broken or unreadable (by this launcher or an older one, which then
        // started empty): its games come back, those that aren't here already, once it reads.
        for aside in set_aside_libraries(dir) {
            if just_broke.as_ref() == Some(&aside) {
                // Library::lenient already kept everything readable from this exact file; move it
                // out of recovery so its play histories aren't absorbed a second time.
                set_aside(&aside, &dir.join("library.recovered.json"));
                let _ = l.save(dir);
                continue;
            }
            let Some(mut v) = std::fs::read(&aside).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
            crate::library_convert::to_current(&mut v);
            let old = Library::lenient(&v);
            let old_owner = old
                .play_owner
                .clone()
                .or_else(|| old.settings.ui.get("play_synced").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string))
                .or_else(|| l.play_owner.clone());
            if l.play_owner.is_none() && l.installed.is_empty() && l.removed_play_history.is_empty() && l.play_accounts.is_empty() {
                l.play_owner = old_owner.clone();
                if l.active_play_id.is_empty() {
                    l.active_play_id = old.active_play_id.clone();
                }
            }
            let old_owner_key = old_owner.as_deref().unwrap_or("");
            let mut back = 0;
            for (id, mut g) in old.installed {
                if !l.installed.contains_key(&id) {
                    let recovered_play = PlayHistory::of_installed(&g);
                    clear_installed_play(&mut g);
                    l.installed.insert(id.clone(), g);
                    l.recover_play_history(old_owner_key, &id, recovered_play);
                    back += 1;
                }
            }
            l.recover_account_stores(&old_owner, &old.active_play_id, old.removed_play_history, old.play_accounts);
            if back > 0 && !l.settings.setup_done && old.settings.setup_done {
                l.settings = old.settings;
            }
            set_aside(&aside, &dir.join("library.recovered.json"));
            let _ = l.save(dir);
        }
        // Brought back just now: there's nothing left to tell the player.
        if l.set_aside_to.as_ref().is_some_and(|f| !f.is_file()) {
            l.set_aside_to = None;
        }
        prune_broken(dir);
        l.tidy_paths();
        l
    }

    /// What the window tells the player when the list couldn't be read as the launcher started:
    /// where the file is, and whether it was set aside (its games come back by themselves once it
    /// reads) or left where it is (nothing is saved over it this time).
    pub fn unread_notice(&self, dir: &Path) -> Option<Value> {
        if self.unread {
            return Some(serde_json::json!({ "kept": false, "file": dir.join("library.json") }));
        }
        self.set_aside_to.as_ref().map(|f| serde_json::json!({ "kept": true, "file": f }))
    }

    /// Places one recovered game's playtime under its original owner instead of the active account.
    fn recover_play_history(&mut self, owner: &str, id: &str, history: PlayHistory) {
        if history == PlayHistory::default() {
            return;
        }
        if self.play_owner.as_deref().unwrap_or("") == owner {
            if let Some(g) = self.installed.get_mut(id) {
                add_play_history(g, history);
            } else {
                self.removed_play_history.entry(id.to_string()).or_default().absorb(history);
            }
            return;
        }
        let store = self.play_accounts.entry(owner.to_string()).or_default();
        if self.installed.contains_key(id) {
            store.installed.entry(id.to_string()).or_default().absorb(history);
        } else {
            store.removed.entry(id.to_string()).or_default().absorb(history);
        }
    }

    /// Merges recovered removed histories, play IDs, and parked accounts under their original owners.
    fn recover_account_stores(
        &mut self,
        old_owner: &Option<String>,
        old_active_id: &str,
        old_removed: BTreeMap<String, PlayHistory>,
        old_accounts: BTreeMap<String, AccountPlayStore>,
    ) {
        let owner = old_owner.as_deref().unwrap_or("");
        if !old_active_id.is_empty() {
            if self.play_owner.as_deref().unwrap_or("") == owner {
                if self.active_play_id.is_empty() {
                    self.active_play_id = old_active_id.to_string();
                }
            } else {
                let store = self.play_accounts.entry(owner.to_string()).or_default();
                if store.play_id.is_empty() {
                    store.play_id = old_active_id.to_string();
                }
            }
        }
        for (id, history) in old_removed {
            self.recover_play_history(owner, &id, history);
        }
        for (uid, old_store) in old_accounts {
            if self.play_owner.as_deref().unwrap_or("") == uid {
                if self.active_play_id.is_empty() && !old_store.play_id.is_empty() {
                    self.active_play_id = old_store.play_id;
                }
                for (id, history) in old_store.installed.into_iter().chain(old_store.removed) {
                    self.recover_play_history(&uid, &id, history);
                }
            } else {
                let dst = self.play_accounts.entry(uid.clone()).or_default();
                if dst.play_id.is_empty() && !old_store.play_id.is_empty() {
                    dst.play_id = old_store.play_id;
                }
                for (id, history) in old_store.installed.into_iter().chain(old_store.removed) {
                    if self.installed.contains_key(&id) {
                        dst.installed.entry(id).or_default().absorb(history);
                    } else {
                        dst.removed.entry(id).or_default().absorb(history);
                    }
                }
            }
        }
    }

    /// As much of a library file as can be read: every game that reads on its own, and each
    /// setting that does.
    pub fn lenient(v: &Value) -> Library {
        let mut l = Library::default();
        if let Some(m) = v.get("installed").and_then(Value::as_object) {
            for (id, g) in m {
                if let Ok(g) = serde_json::from_value::<Installed>(g.clone()) {
                    l.installed.insert(id.clone(), g);
                }
            }
        }
        if let Some(owner) = v.get("play_owner").and_then(Value::as_str) {
            l.play_owner = Some(owner.to_string());
        }
        if let Some(pid) = v.get("active_play_id").and_then(Value::as_str) {
            l.active_play_id = pid.to_string();
        }
        if let Some(removed) = v.get("removed_play_history").and_then(|x| serde_json::from_value::<BTreeMap<String, PlayHistory>>(x.clone()).ok()) {
            l.removed_play_history = removed;
        }
        if let Some(accounts) = v.get("play_accounts").and_then(|x| serde_json::from_value::<BTreeMap<String, AccountPlayStore>>(x.clone()).ok()) {
            l.play_accounts = accounts;
        }
        if let Some(s) = v.get("settings").and_then(Value::as_object) {
            let mut have = serde_json::to_value(&l.settings).unwrap_or(Value::Null);
            for (k, val) in s {
                let mut next = have.clone();
                next[k] = val.clone();
                if serde_json::from_value::<Settings>(next.clone()).is_ok() {
                    have = next;
                }
            }
            if let Ok(s) = serde_json::from_value::<Settings>(have) {
                l.settings = s;
            }
        }
        // Every other field, each one kept when it reads: one that doesn't is left out, not the
        // rest with it. Taken by what the file has rather than a list here, so a field added later
        // (the player's pictures, say) isn't lost when the library is read this way.
        let Some(fields) = v.as_object() else { return l };
        let mut have = serde_json::to_value(&l).unwrap_or(Value::Null);
        for (k, val) in fields {
            if k == "installed" || k == "settings" {
                continue;
            }
            let mut next = have.clone();
            next[k] = val.clone();
            if serde_json::from_value::<Library>(next.clone()).is_ok() {
                have = next;
            }
        }
        serde_json::from_value(have).unwrap_or(l)
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        if self.unread && dir.join("library.json").exists() {
            return Err(std::io::Error::other("library.json couldn't be read when the launcher started, so it isn't replaced"));
        }
        std::fs::create_dir_all(dir)?;
        replace_library_file(dir, &serde_json::to_vec_pretty(self)?)
    }

    /// Games whose folder can't be found right now: deleted, or on a drive that isn't connected.
    /// They stay in the Library, shown as missing, until the player finds them or takes them out.
    pub fn missing(&self) -> Vec<String> {
        self.installed.values().filter(|g| !g.path.is_dir()).map(|g| g.id.clone()).collect()
    }
}

/// library.json as `bytes`, written beside it first: a crash or a full drive partway leaves the old
/// one whole.
pub(crate) fn replace_library_file(dir: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = dir.join("library.json.tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, dir.join("library.json"))
}

/// library.json's bytes. A read that fails though the file is there is tried again a few times:
/// a virus scan or a cloud sync holding it for a moment shouldn't cost the player their list.
pub(crate) fn read_library_file(p: &Path) -> std::io::Result<Vec<u8>> {
    let mut read = std::fs::read(p);
    for _ in 0..4 {
        let there_but_unread = read.as_ref().is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound);
        if !there_but_unread {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
        read = std::fs::read(p);
    }
    read
}

/// `from` moved to `to`, or beside it with the time in its name when `to` is already there: a copy
/// set aside earlier is never replaced by a newer one. Where it went, when it moved.
fn set_aside(from: &Path, to: &Path) -> Option<PathBuf> {
    let free = if to.exists() { dated(to) } else { to.to_path_buf() };
    std::fs::rename(from, &free).ok().map(|_| free)
}

/// The data folder whose unreadable library.json was moved aside in this run, and where it went.
static SET_ASIDE_THIS_RUN: std::sync::Mutex<Option<(PathBuf, PathBuf)>> = std::sync::Mutex::new(None);

/// Where this run moved `dir`'s unreadable library.json, while it's still there to come back.
fn set_aside_this_run(dir: &Path) -> Option<PathBuf> {
    let kept = SET_ASIDE_THIS_RUN.lock().unwrap().clone();
    kept.filter(|(d, to)| d == dir && to.is_file()).map(|(_, to)| to)
}

/// How many damaged copies with a date in their name are kept. They're the ones that never read
/// (one that does is brought back and moved to library.recovered.json), kept only for a look.
const KEEP_BROKEN: usize = 5;

/// The oldest damaged copies past KEEP_BROKEN go, so they don't pile up.
fn prune_broken(dir: &Path) {
    let dated: Vec<PathBuf> = set_aside_libraries(dir).into_iter().filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("library.broken-"))).collect();
    for old in dated.iter().rev().skip(KEEP_BROKEN) {
        let _ = std::fs::remove_file(old);
    }
}

/// `library.broken.json` as `library.broken-2026-11-29-101500.json` (with a number after it, when
/// that's taken too).
fn dated(p: &Path) -> PathBuf {
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let stamp = chrono::Local::now().format("%Y-%m-%d-%H%M%S");
    let mut n = 1;
    loop {
        let name = if n == 1 { format!("{stem}-{stamp}.json") } else { format!("{stem}-{stamp}-{n}.json") };
        let out = p.with_file_name(name);
        if !out.exists() {
            return out;
        }
        n += 1;
    }
}

/// Libraries set aside to be brought back: broken (library.broken.json and dated ones) and
/// unreadable ones, oldest name first.
fn set_aside_libraries(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let aside = name.starts_with("library.broken") || name.starts_with("library.unreadable-");
        aside && name.ends_with(".json") && p.is_file()
    }).collect();
    out.sort();
    out
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The folder name for a game: its catalog id, kept to safe characters.
/// `child` is inside `parent` (not the folder itself), comparing names the way the system does
/// (any case on Windows); a path that steps back up (..) never counts.
pub fn inside(child: &Path, parent: &Path) -> bool {
    use std::path::Component;
    if child.components().any(|c| c == Component::ParentDir) {
        return false;
    }
    let names = |p: &Path| -> Vec<String> {
        p.components()
            .filter(|c| !matches!(c, Component::CurDir))
            .map(|c| { let s = c.as_os_str().to_string_lossy().to_string(); if cfg!(windows) { s.to_lowercase() } else { s } })
            .collect()
    };
    let (c, p) = (names(child), names(parent));
    c.len() > p.len() && c[..p.len()] == p[..]
}

pub fn folder_name(id: &str) -> String {
    let s: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    if s.is_empty() || s.chars().all(|c| c == '-') {
        "game".into()
    } else {
        s
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_backslash_stands_between_folders_on_windows_only() {
        assert_eq!(super::same_path("/games/a\\b".as_ref(), "/games/a/b".as_ref()), cfg!(windows));
    }

    #[test]
    fn a_library_written_twice_is_listed_once_where_letter_case_doesnt_count() {
        let s = super::Settings { library_dir: "/Games/Recomps".into(), library_dirs: vec!["/games/recomps/".into()], ..Default::default() };
        let folders = if cfg!(target_os = "linux") { 2 } else { 1 };
        assert_eq!(s.all_libraries().len(), folders);
    }

    #[test]
    fn a_library_with_a_slash_at_its_end_is_listed_once() {
        let s = super::Settings { library_dir: "/games".into(), library_dirs: vec!["/games/".into()], ..Default::default() };
        assert_eq!(s.all_libraries().len(), 1);
    }

    #[test]
    fn a_game_saved_with_fields_since_removed_still_loads() {
        // boot_hash (the old boot profile's start fingerprint) and one_road (the one-time move), as
        // launchers before their removal wrote them: the game stays, the rest of it as saved.
        let mut v = serde_json::to_value(super::Installed { id: "game".into(), tag: "v1".into(), ..Default::default() }).unwrap();
        v["boot_hash"] = "0123456789ab".into();
        v["one_road"] = "moved".into();
        let lib = serde_json::json!({ "installed": { "game": v } });
        let lib: super::Library = serde_json::from_value(lib).unwrap();
        let g = &lib.installed["game"];
        assert_eq!((g.id.as_str(), g.tag.as_str()), ("game", "v1"));
        let again = serde_json::to_value(g).unwrap();
        assert!(again.get("boot_hash").is_none() && again.get("one_road").is_none());
    }

    #[test]
    fn screenshots_dir_defaults_to_none_and_roundtrips_when_set() {
        assert!(super::Settings::default().screenshots_dir.is_none());
        let old: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(old.screenshots_dir.is_none());
        let custom: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","screenshots_dir":"D:\\Shots"}"#).unwrap();
        let restored: super::Settings = serde_json::from_str(&serde_json::to_string(&custom).unwrap()).unwrap();
        assert_eq!(restored.screenshots_dir, Some(std::path::PathBuf::from("D:\\Shots")));
    }

    #[test]
    fn auto_install_is_on_by_default_and_for_settings_saved_before_it() {
        // On keeps what every launcher before the switch did.
        assert!(super::Settings::default().auto_install);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(settings.auto_install);
    }

    #[test]
    fn auto_install_turned_off_stays_off() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","auto_install":false}"#).unwrap();
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: super::Settings = serde_json::from_str(&saved).unwrap();
        assert!(!restored.auto_install);
    }

    #[test]
    fn the_controller_moves_around_the_desktop_view_by_default_and_for_settings_saved_before_it() {
        // On keeps what every launcher before the switch did.
        assert!(super::Settings::default().pad_desktop);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(settings.pad_desktop);
    }

    #[test]
    fn the_controller_turned_off_on_the_desktop_view_stays_off() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","pad_desktop":false}"#).unwrap();
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: super::Settings = serde_json::from_str(&saved).unwrap();
        assert!(!restored.pad_desktop);
    }

    #[test]
    fn update_all_games_automatically_is_off_by_default_and_for_settings_saved_before_it() {
        assert!(!super::Settings::default().auto_update_all);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.auto_update_all);
    }

    #[test]
    fn new_recomps_for_your_games_is_off_by_default_and_for_settings_saved_before_it() {
        assert!(!super::Settings::default().notify_owned);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","notify":true}"#).unwrap();
        assert!(!settings.notify_owned);
    }

    #[test]
    fn new_recomps_for_your_games_turned_on_stays_on() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","notify_owned":true}"#).unwrap();
        let restored: super::Settings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(restored.notify_owned);
    }

    #[test]
    fn update_all_games_automatically_turned_on_stays_on() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","auto_update_all":true}"#).unwrap();
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: super::Settings = serde_json::from_str(&saved).unwrap();
        assert!(restored.auto_update_all);
    }

    #[test]
    fn update_every_games_mods_automatically_is_off_by_default_and_for_settings_saved_before_it() {
        assert!(!super::Settings::default().mods_auto_all);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.mods_auto_all);
    }

    #[test]
    fn update_every_games_mods_automatically_turned_on_stays_on() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","mods_auto_all":true}"#).unwrap();
        let restored: super::Settings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(restored.mods_auto_all);
    }

    #[test]
    fn build_all_games_again_after_updates_is_off_by_default_and_for_settings_saved_before_it() {
        assert!(!super::Settings::default().rebuild_after_update_all);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.rebuild_after_update_all);
    }

    #[test]
    fn build_all_games_again_after_updates_turned_on_stays_on() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","rebuild_after_update_all":true}"#).unwrap();
        let restored: super::Settings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(restored.rebuild_after_update_all);
    }

    #[test]
    fn update_plugins_automatically_is_off_by_default_and_for_settings_saved_before_it() {
        assert!(!super::Settings::default().plugins_auto);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.plugins_auto);
    }

    #[test]
    fn a_games_own_mods_switch_turned_on_stays_on() {
        let g = Installed { id: "x".into(), mods_auto: true, ..Default::default() };
        let restored: Installed = serde_json::from_str(&serde_json::to_string(&g).unwrap()).unwrap();
        assert!(restored.mods_auto);
    }

    #[test]
    fn run_in_background_is_off_by_default() {
        assert!(!super::Settings::default().close_to_tray);
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.close_to_tray);
    }

    #[test]
    fn start_with_your_pc_is_off_by_default() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games"}"#).unwrap();
        assert!(!settings.start_at_login);
    }

    #[test]
    fn an_existing_background_choice_stays_on() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","close_to_tray":true}"#).unwrap();
        assert!(settings.close_to_tray);
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: super::Settings = serde_json::from_str(&saved).unwrap();
        assert!(restored.close_to_tray);
    }

    #[test]
    fn an_existing_background_choice_stays_off() {
        let settings: super::Settings = serde_json::from_str(r#"{"library_dir":"/games","close_to_tray":false}"#).unwrap();
        assert!(!settings.close_to_tray);
        let saved = serde_json::to_string(&settings).unwrap();
        let restored: super::Settings = serde_json::from_str(&saved).unwrap();
        assert!(!restored.close_to_tray);
    }

    #[test]
    #[cfg(not(windows))]
    fn a_windows_path_reads_on_linux() {
        let d = std::env::temp_dir().join(format!("rl-unix-{}", std::process::id()));
        let base = d.join("issn-windows");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("inFAMOUS Second Son.exe"), b"MZ").unwrap();
        // The folder's own name repeated, the Windows way: found where it is.
        assert_eq!(super::unix_path(&base, std::path::PathBuf::from("issn-windows\\inFAMOUS Second Son.exe")), std::path::PathBuf::from("inFAMOUS Second Son.exe"));
        // Plain backslashes become slashes.
        assert_eq!(super::unix_path(&base, std::path::PathBuf::from("bin\\game.exe")), std::path::PathBuf::from("bin/game.exe"));
        // A Linux path is left alone.
        assert_eq!(super::unix_path(&base, std::path::PathBuf::from("bin/game")), std::path::PathBuf::from("bin/game"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_games_own_pictures_stay_when_it_leaves_and_come_back_with_it() {
        let mut l = Library::default();
        let g = Installed { id: "x".into(), cover_file: Some(PathBuf::from("/c/x-cover.jpg")), ..Default::default() };
        l.installed.insert("x".into(), g);
        assert!(l.forget("x").is_some());
        assert_eq!(l.arts["x"].cover_file, Some(PathBuf::from("/c/x-cover.jpg")));
        // Picked a logo for it while it wasn't installed, then installed it again.
        l.arts.get_mut("x").unwrap().logo_file = Some(PathBuf::from("/c/x-logo.png"));
        l.put("x", Installed { id: "x".into(), ..Default::default() });
        let g = &l.installed["x"];
        assert_eq!((g.cover_file.clone(), g.logo_file.clone()), (Some(PathBuf::from("/c/x-cover.jpg")), Some(PathBuf::from("/c/x-logo.png"))));
        assert!(l.arts.is_empty());
        // A game without pictures leaves nothing behind.
        l.installed.insert("y".into(), Installed { id: "y".into(), ..Default::default() });
        l.forget("y");
        assert!(!l.arts.contains_key("y"));
    }

    /// A phone's Library: one game from the website's list, and one app the player added.
    fn on_a_phone() -> Library {
        let mut l = Library::default();
        for id in ["listed", "android:com.added"] {
            l.put(id, Installed { id: id.into(), updated_at: 100, ..Default::default() });
        }
        l
    }

    /// Its Android games, looked up as `android::sync` does before it asks Android.
    fn asked_about(l: &Library) -> Vec<super::AndroidGame> {
        l.android_games([("com.listed", "listed"), ("com.new", "new")].into_iter())
    }

    /// The ids that leave the Library when the device has only `here`, with no install running.
    fn gone(l: &mut Library, asked: &[super::AndroidGame], here: &[&str]) -> Vec<String> {
        let on_device = here.iter().map(|pkg| (pkg.to_string(), 1)).collect();
        l.forget_uninstalled(asked, &on_device, |_| false).into_iter().map(|g| g.id).collect()
    }

    #[test]
    fn a_listed_android_game_uninstalled_outside_the_launcher_leaves_the_library() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        assert_eq!(gone(&mut l, &asked, &["com.added"]), ["listed"]);
        assert!(!l.installed.contains_key("listed"));
    }

    #[test]
    fn an_app_the_player_added_leaves_the_library_once_uninstalled() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        assert_eq!(gone(&mut l, &asked, &["com.listed"]), ["android:com.added"]);
        assert!(!l.installed.contains_key("android:com.added"));
    }

    #[test]
    fn an_android_game_that_finished_installing_after_android_was_asked_stays() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        l.put("new", Installed { id: "new".into(), updated_at: 200, ..Default::default() });
        assert!(gone(&mut l, &asked, &["com.listed", "com.added"]).is_empty());
        assert!(l.installed.contains_key("new"));
    }

    #[test]
    fn an_android_game_installed_again_after_android_was_asked_stays() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        l.put("listed", Installed { id: "listed".into(), updated_at: 200, ..Default::default() });
        assert!(gone(&mut l, &asked, &["com.added"]).is_empty());
        assert!(l.installed.contains_key("listed"));
    }

    #[test]
    fn an_android_game_installed_in_the_second_it_was_found_on_the_device_stays() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        l.put("listed", Installed { id: "listed".into(), updated_at: 100, asset: "game.apk".into(), ..Default::default() });
        assert!(gone(&mut l, &asked, &["com.added"]).is_empty());
        assert!(l.installed.contains_key("listed"));
    }

    #[test]
    fn an_android_game_stays_while_it_installs() {
        let mut l = on_a_phone();
        let asked = asked_about(&l);
        let on_device = [("com.added".to_string(), 1)].into();
        assert!(l.forget_uninstalled(&asked, &on_device, |id| id == "listed").is_empty());
        assert!(l.installed.contains_key("listed"));
    }

    #[test]
    fn a_games_own_grid_picture_stays_when_it_leaves_and_comes_back_with_it() {
        let mut l = Library::default();
        let g = Installed { id: "x".into(), grid_file: Some(PathBuf::from("/c/x-grid.jpg")), ..Default::default() };
        l.installed.insert("x".into(), g);
        assert!(l.forget("x").is_some());
        assert_eq!(l.arts["x"].grid_file, Some(PathBuf::from("/c/x-grid.jpg")));
        assert!(!l.arts["x"].is_empty());
        l.put("x", Installed { id: "x".into(), ..Default::default() });
        assert_eq!(l.installed["x"].grid_file, Some(PathBuf::from("/c/x-grid.jpg")));
        assert!(l.arts.is_empty());
    }

    #[test]
    fn an_uninstalled_game_leaves_the_list_of_games_whose_updates_wait() {
        let mut l = Library::default();
        l.settings.ui = serde_json::json!({ "auto_update_skip": ["x", "y"] });
        l.installed.insert("x".into(), Installed { id: "x".into(), ..Default::default() });
        l.forget("x");
        assert_eq!(l.settings.ui["auto_update_skip"], serde_json::json!(["y"]));
    }

    #[test]
    fn an_uninstalled_game_leaves_the_list_of_games_that_build_on_play() {
        let mut l = Library::default();
        l.settings.ui = serde_json::json!({ "rebuild_after_update_skip": ["x", "y"] });
        l.installed.insert("x".into(), Installed { id: "x".into(), ..Default::default() });
        l.forget("x");
        assert_eq!(l.settings.ui["rebuild_after_update_skip"], serde_json::json!(["y"]));
    }

    #[test]
    fn an_uninstalled_game_leaves_the_list_of_games_whose_mods_wait() {
        let mut l = Library::default();
        l.settings.ui = serde_json::json!({ "mods_auto_skip": ["x", "y"] });
        l.installed.insert("x".into(), Installed { id: "x".into(), ..Default::default() });
        l.forget("x");
        assert_eq!(l.settings.ui["mods_auto_skip"], serde_json::json!(["y"]));
    }

    use super::*;

    /// A library file with one game this launcher can't read (a number saved as text), beside a
    /// cover the player chose for a game that isn't installed.
    fn library_with_a_broken_game() -> Value {
        serde_json::json!({
            "installed": { "a": { "id": "a", "name": "A", "tag": "v1", "path": "/x/a", "played_secs": "lots" } },
            "settings": { "library_dir": "/lib" },
            "arts": { "c": { "cover_file": "/covers/c.png" } }
        })
    }

    #[test]
    fn reading_a_damaged_library_keeps_the_players_pictures() {
        let l = Library::lenient(&library_with_a_broken_game());
        assert_eq!(l.arts.get("c").and_then(|a| a.cover_file.clone()), Some(PathBuf::from("/covers/c.png")));
    }

    #[test]
    fn a_damaged_library_is_saved_again_with_the_players_pictures() {
        let d = std::env::temp_dir().join(format!("rl-library-damaged-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("library.json"), library_with_a_broken_game().to_string()).unwrap();
        Library::load(&d);
        let again = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert!(again.arts.contains_key("c"));
    }

    #[test]
    fn reading_a_damaged_library_keeps_every_field_that_reads() {
        let mut v = library_with_a_broken_game();
        v["seen_apps"] = serde_json::json!(["x"]);
        v["mods"] = serde_json::json!("not a list of mods");
        let l = Library::lenient(&v);
        assert_eq!(l.seen_apps, vec!["x".to_string()]);
        assert!(l.mods.is_empty());
    }

    #[test]
    fn a_mod_read_in_a_way_this_launcher_does_not_know_keeps_every_mod() {
        let v = serde_json::json!({"mods": {"x": [
            {"full": "gb:1", "name": "New", "version": "1", "files": ["dir:New"], "place": "{install}/mods", "loader": {"kind": "from-a-newer-launcher", "names": ["cars"]}},
            {"full": "gb:2", "name": "Old", "version": "1", "files": ["a.o2r"]}
        ]}});
        let l: Library = serde_json::from_value(v).unwrap();
        assert_eq!(l.mods["x"].len(), 2);
        // Written back as it was, for the launcher that does know it.
        assert_eq!(serde_json::to_value(&l).unwrap()["mods"]["x"][0]["loader"]["names"][0], "cars");
    }

    /// A game updated the way Android's install does it: the new release, on top of the choices.
    fn updated(had: &Installed) -> Installed {
        Installed { id: had.id.clone(), tag: "v2".into(), ..had.choices() }
    }

    #[test]
    fn a_game_with_cloud_saves_off_keeps_them_off_through_an_update() {
        let every_game_on = serde_json::json!({ "cloud_all": true });
        let off = Installed { id: "x".into(), tag: "v1".into(), cloud: Some(false), ..Default::default() };
        assert!(!updated(&off).cloud_on(&every_game_on));
        let not_asked = Installed { cloud: None, ..off };
        assert!(updated(&not_asked).cloud_on(&every_game_on), "still goes by Settings");
    }

    #[test]
    fn an_update_keeps_the_players_time_pictures_and_switches() {
        let had = Installed {
            id: "x".into(), tag: "v1".into(), played_secs: 60, last_played: 100, sessions: vec![[40, 60]], auto_update: true,
            cover_file: Some("covers/x.png".into()), grid_file: Some("covers/x-grid.png".into()), save_place: Some("/saves/x".into()), more_save_places: vec!["/saves/y".into()], ..Default::default()
        };
        let g = updated(&had);
        assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (60, 100, &[[40, 60]][..]));
        assert_eq!((g.cover_file, g.auto_update), (had.cover_file, true));
        assert_eq!(g.grid_file, had.grid_file);
        assert_eq!((g.save_place, g.more_save_places), (had.save_place, had.more_save_places));
    }

    #[test]
    fn nothing_of_the_old_release_is_a_choice() {
        let had = Installed {
            tag: "v1".into(), version: "1".into(), sha256: "aa".into(), verified: true, pinned: true, prev_tag: "v0".into(), files: vec!["game".into()],
            exe: Some("game".into()), set_up: "v1".into(), release_file: Some(serde_json::json!({ "format": 1 })), ..Default::default()
        };
        assert_eq!(serde_json::to_value(had.choices()).unwrap(), serde_json::to_value(Installed::default()).unwrap());
    }

    #[test]
    fn reinstall_restores_saved_play_history() {
        let mut l = Library::default();
        let mut g = Installed { id: "series".into(), played_secs: 90, last_played: 200, sessions: vec![[110, 90]], ..Default::default() };
        g.games.insert("first".into(), crate::games::Played {
            played_secs: 90, last_played: 200, sessions: vec![[110, 90]], set_up: "v1".into(), ..Default::default()
        });
        l.put("series", g);
        l.forget("series").unwrap();

        let saved = serde_json::to_value(&l).unwrap();
        let mut l: Library = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(Library::lenient(&saved).removed_play_history, l.removed_play_history);
        l.put("series", Installed { id: "series".into(), ..Default::default() });

        let g = &l.installed["series"];
        assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (90, 200, &[[110, 90]][..]));
        let game = &g.games["first"];
        assert_eq!((game.played_secs, game.last_played, game.sessions.as_slice()), (90, 200, &[[110, 90]][..]));
        assert!(game.set_up.is_empty());
        assert!(l.removed_play_history.is_empty());
    }

    #[test]
    fn restored_play_history_adds_to_time_already_there() {
        let mut l = Library::default();
        l.put("x", Installed { id: "x".into(), played_secs: 60, last_played: 100, sessions: vec![[40, 60]], ..Default::default() });
        l.forget("x").unwrap();
        l.put("x", Installed { id: "x".into(), played_secs: 30, last_played: 300, sessions: vec![[270, 30]], ..Default::default() });

        let g = &l.installed["x"];
        assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (90, 300, &[[40, 60], [270, 30]][..]));
    }

    #[test]
    fn renamed_project_takes_its_old_play_history() {
        let mut l = Library::default();
        l.put("old", Installed { id: "old".into(), played_secs: 60, last_played: 100, ..Default::default() });
        l.forget("old").unwrap();
        l.move_play_history("old", "new");
        l.put("new", Installed { id: "new".into(), ..Default::default() });

        assert_eq!(l.installed["new"].played_secs, 60);
        assert!(l.removed_play_history.is_empty());
    }

    #[test]
    fn switching_versions_brings_the_old_ones_play_time_along() {
        let mut l = Library::default();
        l.put("hookshot", Installed { id: "hookshot".into(), played_secs: 600, last_played: 500, sessions: vec![[100, 600]], ..Default::default() });
        l.put("longshot", Installed { id: "longshot".into(), played_secs: 60, last_played: 900, sessions: vec![[840, 60]], ..Default::default() });
        l.forget("hookshot").unwrap();

        assert!(l.take_play_history("hookshot", "longshot"));
        let g = &l.installed["longshot"];
        assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (660, 900, &[[100, 600], [840, 60]][..]));
        // Not counted twice if the old version is installed again.
        assert!(l.removed_play_history.is_empty());
    }

    #[test]
    fn uninstalling_the_old_version_ends_the_switch_waiting_for_it() {
        let mut l = Library::default();
        l.put("hookshot", Installed { id: "hookshot".into(), ..Default::default() });
        l.settings.ui = serde_json::json!({ "switch_completely": { "longshot": "hookshot", "other": "third" } });
        l.forget("hookshot").unwrap();
        assert_eq!(l.settings.ui["switch_completely"], serde_json::json!({ "other": "third" }));
    }

    #[test]
    fn uninstalling_the_new_version_ends_its_switch() {
        let mut l = Library::default();
        l.put("longshot", Installed { id: "longshot".into(), ..Default::default() });
        l.settings.ui = serde_json::json!({ "switch_completely": { "longshot": "hookshot" } });
        l.forget("longshot").unwrap();
        assert_eq!(l.settings.ui["switch_completely"], serde_json::json!({}));
    }

    #[test]
    fn switching_from_a_version_never_played_moves_nothing() {
        let mut l = Library::default();
        l.put("longshot", Installed { id: "longshot".into(), played_secs: 60, ..Default::default() });
        assert!(!l.take_play_history("hookshot", "longshot"));
        assert_eq!(l.installed["longshot"].played_secs, 60);
    }

    fn shortcut(file: &str, menu: bool) -> crate::shortcuts::Made {
        crate::shortcuts::Made { file: PathBuf::from(file), menu, target: PathBuf::from("/bin/recomplauncher"), direct: false, game: None }
    }

    #[test]
    fn switching_versions_moves_a_games_own_shortcuts() {
        let mut l = Library::default();
        l.note_shortcuts("hookshot", &[shortcut("/d/Hookshot.desktop", false)]);
        assert_eq!(l.shortcuts_to_move("hookshot"), Some(vec![shortcut("/d/Hookshot.desktop", false)]));
    }

    #[test]
    fn moved_shortcuts_become_the_new_versions() {
        let mut l = Library::default();
        l.note_shortcuts("hookshot", &[shortcut("/d/Hookshot.desktop", false)]);
        assert!(l.note_moved_shortcuts("hookshot", "longshot", &[shortcut("/d/Longshot.desktop", false)], &[]));
        assert_eq!(l.shortcuts.get("hookshot"), None);
        assert_eq!(l.shortcuts["longshot"], vec![shortcut("/d/Longshot.desktop", false)]);
    }

    #[test]
    fn an_old_shortcut_left_behind_stays_the_old_versions() {
        let mut l = Library::default();
        let stuck = shortcut("/d/Hookshot.desktop", false);
        l.note_shortcuts("hookshot", &[stuck.clone(), shortcut("/m/Hookshot.desktop", true)]);
        assert!(!l.note_moved_shortcuts("hookshot", "longshot", &[shortcut("/d/Longshot.desktop", false)], std::slice::from_ref(&stuck)));
        assert_eq!(l.shortcuts["hookshot"], vec![stuck]);
        assert_eq!(l.shortcuts["longshot"], vec![shortcut("/d/Longshot.desktop", false)]);
    }

    #[test]
    fn switching_versions_stops_at_shortcuts_for_one_game_of_several() {
        let mut l = Library::default();
        l.note_shortcuts("pack", &[shortcut("/d/Pack.desktop", false)]);
        l.note_shortcuts(&crate::games::full("pack", "first"), &[shortcut("/d/First.desktop", false)]);
        assert_eq!(l.shortcuts_to_move("pack"), None);
    }

    #[test]
    fn a_shortcut_written_over_by_another_version_is_that_versions_now() {
        let mut l = Library::default();
        l.note_shortcuts("hookshot", &[shortcut("/desk/Ocarina-of-Time.desktop", false), shortcut("/menu/Ocarina-of-Time.desktop", true)]);
        l.note_shortcuts("longshot", &[shortcut("/desk/Ocarina-of-Time.desktop", false)]);
        assert_eq!(l.shortcuts["hookshot"], [shortcut("/menu/Ocarina-of-Time.desktop", true)]);
        assert_eq!(l.shortcuts["longshot"], [shortcut("/desk/Ocarina-of-Time.desktop", false)]);
        // Uninstalling Hookshot no longer takes away Longshot's.
        assert_eq!(l.take_shortcuts("hookshot"), [shortcut("/menu/Ocarina-of-Time.desktop", true)]);
    }

    #[cfg(windows)]
    #[test]
    fn on_windows_a_shortcut_of_the_same_name_in_another_case_is_the_same_one() {
        let mut l = Library::default();
        l.note_shortcuts("hookshot", &[shortcut(r"C:\desk\Game.lnk", false)]);
        l.note_shortcuts("longshot", &[shortcut(r"C:\desk\game.lnk", false)]);
        assert!(l.take_shortcuts("hookshot").is_empty());
        assert_eq!(l.take_shortcuts("longshot").len(), 1);
    }

    #[test]
    fn a_recomps_shortcuts_go_with_its_games_shortcuts_but_not_another_recomps() {
        let mut l = Library::default();
        l.note_shortcuts("series", &[shortcut("/desk/Series.desktop", false)]);
        l.note_shortcuts(&crate::games::full("series", "first"), &[shortcut("/desk/First.desktop", false)]);
        l.note_shortcuts("series2", &[shortcut("/desk/Series 2.desktop", false)]);
        let taken = l.take_shortcuts("series");
        assert_eq!(taken.len(), 2);
        assert_eq!(l.shortcuts.keys().collect::<Vec<_>>(), ["series2"]);
    }

    #[test]
    fn renamed_project_takes_its_old_shortcuts() {
        let mut l = Library::default();
        l.note_shortcuts("old", &[shortcut("/desk/Game.desktop", false)]);
        l.note_shortcuts(&crate::games::full("old", "first"), &[shortcut("/desk/First.desktop", false)]);
        l.move_shortcut_records("old", "new");
        assert_eq!(l.take_shortcuts("new").len(), 2);
        assert!(l.shortcuts.is_empty());
    }

    #[test]
    fn the_players_copies_in_a_library_are_never_one_games_folder() {
        let libs = [PathBuf::from("/games/library")];
        assert!(super::shared_folder(Path::new("/games/library/Game Copies"), &libs));
        assert!(!super::shared_folder(Path::new("/games/library/cavequest"), &libs));
        assert!(!super::shared_folder(Path::new("/games/library/Game Copies/cavequest"), &libs));
        assert!(!super::shared_folder(Path::new("/games/other/Game Copies"), &libs));
    }

    #[test]
    fn the_shortcuts_the_launcher_made_are_kept_in_the_library_file() {
        let mut l = Library::default();
        l.note_shortcuts("x", &[shortcut("/desk/X.desktop", false)]);
        let back: Library = serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
        assert_eq!(back.shortcuts["x"], [shortcut("/desk/X.desktop", false)]);
        // A library from before keeps none, and writes none.
        assert!(!serde_json::to_string(&Library::default()).unwrap().contains("shortcuts"));
    }

    fn series_with_two_games() -> Library {
        let mut l = Library::default();
        let mut g = Installed { id: "series".into(), played_secs: 150, last_played: 400, sessions: vec![[100, 50], [300, 100]], set_up: "v1".into(), ..Default::default() };
        g.games.insert("first".into(), crate::games::Played { played_secs: 50, last_played: 150, sessions: vec![[100, 50]], set_up: "v1".into(), ..Default::default() });
        g.games.insert("second".into(), crate::games::Played { played_secs: 100, last_played: 400, sessions: vec![[300, 100]], ..Default::default() });
        l.installed.insert("series".into(), g);
        l
    }

    #[test]
    fn reset_play_clears_a_recomp_and_its_games() {
        let mut l = series_with_two_games();
        let ids = l.reset_play("series").unwrap();
        assert_eq!(ids, vec!["series", "series--first", "series--second"]);
        let g = &l.installed["series"];
        assert_eq!((g.played_secs, g.last_played, g.sessions.len()), (0, 0, 0));
        assert_eq!(g.games["second"].played_secs, 0);
        assert!(l.play_entries(None, 0).is_empty());
    }

    #[test]
    fn upgrade_gives_existing_playtime_and_id_to_last_synced_account() {
        let mut l = series_with_two_games();
        l.settings.ui = serde_json::json!({ "play_synced": "alice" });
        assert!(l.sync_play_account("alice", "legacy-id", || "new-id".into()));
        assert_eq!(l.play_owner.as_deref(), Some("alice"));
        assert_eq!(l.active_play_id, "legacy-id");
        assert_eq!(l.installed["series"].played_secs, 150);
        assert_eq!(l.installed["series"].games["first"].played_secs, 50);
    }

    #[test]
    fn upgrade_while_signed_out_parks_last_synced_accounts_playtime() {
        let mut l = series_with_two_games();
        l.settings.ui = serde_json::json!({ "play_synced": "alice" });
        assert!(l.sync_play_account("", "legacy-id", || "new-id".into()));
        assert_eq!(l.play_owner.as_deref(), Some(""));
        assert_eq!(l.installed["series"].played_secs, 0);
        assert_eq!(l.play_accounts["alice"].play_id, "legacy-id");
        assert_eq!(l.play_accounts["alice"].installed["series"].recomp.played_secs, 150);
    }

    #[test]
    fn switching_accounts_isolates_playtime_and_play_ids_and_keeps_setup() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.removed_play_history.insert("old".into(), PlayHistory {
            recomp: crate::games::Played { played_secs: 40, last_played: 90, sessions: vec![[50, 40]], ..Default::default() },
            ..Default::default()
        });
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        assert_eq!(l.active_play_id, "bob-id");
        assert_eq!(l.installed["series"].played_secs, 0);
        assert_eq!(l.installed["series"].games["first"].played_secs, 0);
        assert_eq!(l.installed["series"].set_up, "v1");
        assert_eq!(l.installed["series"].games["first"].set_up, "v1");
        assert!(l.removed_play_history.is_empty());
        assert!(l.play_entries(None, 0).is_empty());

        // Bob plays and resets his own time without affecting Alice.
        l.installed.get_mut("series").unwrap().played_secs = 200;
        l.installed.get_mut("series").unwrap().last_played = 500;
        l.reset_play("series");
        l.installed.get_mut("series").unwrap().played_secs = 75;
        l.installed.get_mut("series").unwrap().last_played = 600;

        // Survives JSON round-trip with both accounts intact.
        let l: Library = serde_json::from_str(&serde_json::to_string(&l).unwrap()).unwrap();
        let mut l = l;
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.active_play_id, "alice-id");
        assert_eq!(l.installed["series"].played_secs, 150);
        assert_eq!(l.installed["series"].games["second"].played_secs, 100);
        assert_eq!(l.removed_play_history["old"].recomp.played_secs, 40);
        assert_eq!(l.play_accounts["bob"].play_id, "bob-id");
        assert_eq!(l.play_accounts["bob"].installed["series"].recomp.played_secs, 75);
    }

    #[test]
    fn first_sign_in_after_signed_out_play_adopts_guest_time() {
        let mut l = series_with_two_games();
        l.sync_play_account("", "legacy-id", || "unused".into());
        l.sync_play_account("alice", "legacy-id", || "new-id".into());
        assert_eq!(l.play_owner.as_deref(), Some("alice"));
        assert_eq!(l.active_play_id, "legacy-id");
        assert_eq!(l.installed["series"].played_secs, 150);
    }

    #[test]
    fn signed_out_play_after_first_account_stays_out_of_second_account() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.sync_play_account("", "alice-id", || "unused".into());
        l.installed.get_mut("series").unwrap().played_secs = 33;
        l.installed.get_mut("series").unwrap().last_played = 44;
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        assert_eq!(l.installed["series"].played_secs, 0);
        assert_eq!(l.play_accounts[""].installed["series"].recomp.played_secs, 33);
        assert_eq!(l.active_play_id, "bob-id");
    }

    #[test]
    fn game_uninstalled_by_another_account_keeps_parked_playtime() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.forget("series");
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.removed_play_history["series"].recomp.played_secs, 150);
        assert_eq!(l.removed_play_history["series"].games["second"].played_secs, 100);
    }

    #[test]
    fn removed_history_restores_into_game_reinstalled_by_another_account() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.forget("series");
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.put("series", Installed { id: "series".into(), ..Default::default() });
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.installed["series"].played_secs, 150);
        assert_eq!(l.installed["series"].games["second"].played_secs, 100);
        assert!(!l.removed_play_history.contains_key("series"));
    }

    #[test]
    fn move_play_history_renames_parked_installed_and_removed_entries() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.removed_play_history.insert("old-gone".into(), PlayHistory {
            recomp: crate::games::Played { played_secs: 25, last_played: 50, ..Default::default() },
            ..Default::default()
        });
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.move_play_history("series", "series-new");
        l.move_play_history("old-gone", "new-gone");
        if let Some(mut g) = l.installed.remove("series") {
            g.id = "series-new".into();
            l.put("series-new", g);
        }
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.installed["series-new"].played_secs, 150);
        assert_eq!(l.removed_play_history["new-gone"].recomp.played_secs, 25);
    }

    #[test]
    fn session_finishing_after_account_switch_credits_starting_account() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.record_session_for("alice", "series", Some("first"), 500, 60, 560);
        assert_eq!(l.installed["series"].played_secs, 0);
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.installed["series"].played_secs, 210);
        assert_eq!(l.installed["series"].games["first"].played_secs, 110);
    }

    #[test]
    fn apply_live_playtime_keeps_active_accounts_hours_and_update_setup() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        let mut updated = l.installed["series"].clone();
        updated.set_up = "v2".into();
        updated.games.get_mut("first").unwrap().set_up = "v2".into();
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.installed.get_mut("series").unwrap().played_secs = 20;
        l.installed.get_mut("series").unwrap().last_played = 700;
        l.installed.get_mut("series").unwrap().sessions = vec![[680, 20]];
        l.apply_live_playtime("series", &mut updated);
        assert_eq!(updated.played_secs, 20);
        assert_eq!(updated.games["first"].played_secs, 0);
        assert_eq!(updated.set_up, "v2");
        assert_eq!(updated.games["first"].set_up, "v2");
    }

    #[test]
    fn recovering_a_library_keeps_original_account_ownership() {
        let mut old = series_with_two_games();
        old.sync_play_account("alice", "alice-id", || "unused".into());
        old.play_accounts.insert("carol".into(), AccountPlayStore {
            play_id: "carol-id".into(),
            installed: BTreeMap::from([("series".into(), PlayHistory {
                recomp: crate::games::Played { played_secs: 90, last_played: 300, ..Default::default() },
                ..Default::default()
            })]),
            ..Default::default()
        });
        let mut active = Library::default();
        active.sync_play_account("bob", "bob-id", || "bob-id".into());
        for (id, mut g) in old.installed {
            let play = PlayHistory::of_installed(&g);
            clear_installed_play(&mut g);
            active.installed.insert(id.clone(), g);
            active.recover_play_history(old.play_owner.as_deref().unwrap_or(""), &id, play);
        }
        active.recover_account_stores(&old.play_owner, &old.active_play_id, old.removed_play_history, old.play_accounts);
        assert_eq!(active.installed["series"].played_secs, 0);
        assert_eq!(active.play_accounts["alice"].play_id, "alice-id");
        assert_eq!(active.play_accounts["alice"].installed["series"].recomp.played_secs, 150);
        assert_eq!(active.play_accounts["carol"].play_id, "carol-id");
        assert_eq!(active.play_accounts["carol"].installed["series"].recomp.played_secs, 90);
    }

    #[test]
    fn loading_a_partially_broken_library_does_not_double_play_histories() {
        let d = std::env::temp_dir().join(format!("rl-library-no-double-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.removed_play_history.insert("gone".into(), PlayHistory {
            recomp: crate::games::Played { played_secs: 60, last_played: 100, sessions: vec![[40, 60]], ..Default::default() },
            ..Default::default()
        });
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        let mut v = serde_json::to_value(&l).unwrap();
        v["mods"] = serde_json::json!("not a valid map");
        std::fs::write(d.join("library.json"), serde_json::to_vec_pretty(&v).unwrap()).unwrap();

        let loaded = Library::load(&d);
        let reloaded = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(loaded.play_accounts["alice"].installed["series"].recomp.played_secs, 150);
        assert_eq!(loaded.play_accounts["alice"].removed["gone"].recomp.played_secs, 60);
        assert_eq!(reloaded.play_accounts["alice"].installed["series"].recomp.played_secs, 150);
        assert_eq!(reloaded.play_accounts["alice"].removed["gone"].recomp.played_secs, 60);
    }

    #[test]
    fn recovering_an_unreadable_library_into_empty_state_restores_owner_for_sign_in_and_out() {
        let d = std::env::temp_dir().join(format!("rl-library-empty-recover-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut old = series_with_two_games();
        old.sync_play_account("alice", "alice-id", || "unused".into());
        std::fs::write(d.join("library.unreadable-2027-01-01-000000.json"), serde_json::to_vec_pretty(&old).unwrap()).unwrap();

        let mut loaded = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(loaded.play_owner.as_deref(), Some("alice"));
        loaded.sync_play_account("alice", "other-legacy", || "unused".into());
        assert_eq!(loaded.active_play_id, "alice-id");
        assert_eq!(loaded.installed["series"].played_secs, 150);

        loaded.sync_play_account("", "other-legacy", || "unused".into());
        assert_eq!(loaded.installed["series"].played_secs, 0);
        assert_eq!(loaded.play_accounts["alice"].installed["series"].recomp.played_secs, 150);
    }

    #[test]
    fn first_init_prefers_parked_play_id_over_legacy_id() {
        let mut l = Library::default();
        l.play_accounts.insert("alice".into(), AccountPlayStore {
            play_id: "parked-id".into(),
            installed: BTreeMap::from([("series".into(), PlayHistory {
                recomp: crate::games::Played { played_secs: 45, last_played: 100, ..Default::default() },
                ..Default::default()
            })]),
            ..Default::default()
        });
        l.sync_play_account("alice", "legacy-id", || "new-id".into());
        assert_eq!(l.active_play_id, "parked-id");
        assert_eq!(l.removed_play_history["series"].recomp.played_secs, 45);
    }

    #[test]
    fn take_play_history_moves_parked_accounts_even_when_active_has_none() {
        let mut l = series_with_two_games();
        l.sync_play_account("alice", "alice-id", || "unused".into());
        l.removed_play_history.insert("old-gone".into(), PlayHistory {
            recomp: crate::games::Played { played_secs: 25, last_played: 50, ..Default::default() },
            ..Default::default()
        });
        l.sync_play_account("bob", "alice-id", || "bob-id".into());
        l.put("next", Installed { id: "next".into(), ..Default::default() });
        l.forget("series");
        assert!(l.take_play_history("series", "next"));
        assert!(l.take_play_history("old-gone", "next"));
        l.sync_play_account("alice", "alice-id", || "other".into());
        assert_eq!(l.installed["next"].played_secs, 175);
        assert!(!l.removed_play_history.contains_key("series"));
        assert!(!l.removed_play_history.contains_key("old-gone"));
    }

    #[test]
    fn recovering_pre_upgrade_library_uses_play_synced_owner() {
        let d = std::env::temp_dir().join(format!("rl-library-preupgrade-recover-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut old = series_with_two_games();
        old.settings.ui = serde_json::json!({ "play_synced": "alice" });
        std::fs::write(d.join("library.unreadable-2027-01-01-000000.json"), serde_json::to_vec_pretty(&old).unwrap()).unwrap();
        let mut fresh = Library::default();
        fresh.sync_play_account("alice", "alice-id", || "alice-id".into());
        fresh.save(&d).unwrap();

        let loaded = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(loaded.installed["series"].played_secs, 150);
        assert!(!loaded.play_accounts.contains_key(""));
    }

    #[test]
    fn reset_play_keeps_setup_state() {
        let mut l = series_with_two_games();
        l.reset_play("series").unwrap();
        assert_eq!(l.installed["series"].set_up, "v1");
        assert_eq!(l.installed["series"].games["first"].set_up, "v1");
    }

    #[test]
    fn reset_play_of_one_game_takes_its_time_off_the_recomp() {
        let mut l = series_with_two_games();
        let ids = l.reset_play("series--second").unwrap();
        assert_eq!(ids, vec!["series--second", "series"]);
        let g = &l.installed["series"];
        assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (50, 150, &[[100, 50]][..]));
        assert_eq!(g.games["second"].played_secs, 0);
        assert_eq!(g.games["first"].played_secs, 50);
    }

    #[test]
    fn reset_play_of_a_game_not_installed_is_none() {
        let mut l = series_with_two_games();
        assert!(l.reset_play("other").is_none());
        assert!(l.reset_play("series--third").is_none());
    }

    #[test]
    fn play_entries_cover_installed_games_and_their_games() {
        let mut l = Library::default();
        let mut g = Installed { id: "bundle".into(), played_secs: 90, last_played: 200, ..Default::default() };
        g.games.insert("first".into(), crate::games::Played { played_secs: 60, last_played: 150, ..Default::default() });
        l.put("bundle", g);

        let ids: Vec<String> = l.play_entries(None, 0).into_iter().map(|e| e.game).collect();
        assert_eq!(ids, ["bundle", "bundle--first"]);
    }

    #[test]
    fn play_entries_include_uninstalled_games() {
        let mut l = Library::default();
        l.put("gone", Installed { id: "gone".into(), played_secs: 30, last_played: 100, ..Default::default() });
        l.forget("gone").unwrap();

        let gone = PlayEntry { game: "gone".into(), secs: 30, last: 100, count: 0, longest: 0, recent: vec![] };
        assert_eq!(l.play_entries(None, 0), [gone]);
    }

    #[test]
    fn play_entries_carry_each_games_recent_sessions() {
        let mut l = Library::default();
        let mut g = Installed { id: "bundle".into(), played_secs: 90, last_played: 200, sessions: vec![[110, 90]], ..Default::default() };
        g.games.insert("first".into(), crate::games::Played { played_secs: 60, last_played: 150, sessions: vec![[90, 60]], ..Default::default() });
        l.put("bundle", g);

        let recent: Vec<Vec<[u64; 2]>> = l.play_entries(None, 0).into_iter().map(|e| e.recent).collect();
        assert_eq!(recent, [vec![[110, 90]], vec![[90, 60]]]);
    }

    #[test]
    fn older_sessions_count_but_are_not_sent() {
        let mut l = Library::default();
        let sessions = vec![[10, 500], [100, 60], [200, 30]];
        l.put("g", Installed { id: "g".into(), played_secs: 590, last_played: 230, sessions, ..Default::default() });

        let e = &l.play_entries(None, 100)[0];
        assert_eq!((e.count, e.longest, e.recent.as_slice()), (3, 500, &[[100, 60], [200, 30]][..]));
    }

    #[test]
    fn play_entries_leave_out_own_builds_and_unplayed_games() {
        let mut l = Library::default();
        l.put("local-test", Installed { id: "local-test".into(), played_secs: 30, local: true, ..Default::default() });
        l.put("fresh", Installed { id: "fresh".into(), ..Default::default() });

        assert!(l.play_entries(None, 0).is_empty());
    }

    #[test]
    fn play_entries_leave_out_the_players_own_android_apps() {
        let mut l = Library::default();
        let id = "android:com.example.kart";
        l.put(id, Installed { id: id.into(), played_secs: 30, ..Default::default() });
        assert!(l.play_entries(None, 0).is_empty());
    }

    #[test]
    fn play_entries_for_one_game_only() {
        let mut l = Library::default();
        l.put("a", Installed { id: "a".into(), played_secs: 30, ..Default::default() });
        l.put("b", Installed { id: "b".into(), played_secs: 40, ..Default::default() });

        let ids: Vec<String> = l.play_entries(Some(&["b".to_string()]), 0).into_iter().map(|e| e.game).collect();
        assert_eq!(ids, ["b"]);
    }

    #[test]
    fn round_trip_and_old_files_still_load() {
        let d = std::env::temp_dir().join(format!("rl-lib-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let mut l = Library::default();
        l.installed.insert("z".into(), Installed { id: "z".into(), name: "Z".into(), tag: "v1".into(), path: d.clone(), ..Default::default() });
        l.save(&d).unwrap();
        let back = Library::load(&d);
        assert_eq!(back.installed["z"].tag, "v1");
        std::fs::write(d.join("library.json"), br#"{"installed":{},"settings":{"library_dir":"/x"}}"#).unwrap();
        let old = Library::load(&d);
        assert!(old.settings.check_updates);
        std::fs::write(d.join("library.json"), b"{broken").unwrap();
        assert!(Library::load(&d).installed.is_empty());
        assert!(d.join("library.broken.json").is_file());
    }

    #[test]
    fn a_copy_check_without_its_files_loads_and_counts_as_not_read() {
        let d = std::env::temp_dir().join(format!("rl-lib-old-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let copy = d.join("game.iso");
        std::fs::write(&copy, b"disc bytes").unwrap();
        let read = CheckFile::stamp(&copy).unwrap();
        let saved = serde_json::json!({ "format": crate::library_convert::FORMAT, "installed": { "z": {
            "id": "z", "name": "Z", "tag": "v1", "path": d.join("Z"), "played_secs": 40,
            "input_checks": { "game": { "path": read.path, "size": read.size, "modified": read.modified, "crc32": "0011aabb" } }
        } }, "settings": { "library_dir": d, "setup_done": true } });
        std::fs::write(d.join("library.json"), saved.to_string()).unwrap();

        let l = Library::load(&d);
        assert!(!d.join("library.broken.json").exists());
        let z = &l.installed["z"];
        assert_eq!((z.name.as_str(), z.tag.as_str(), z.played_secs), ("Z", "v1", 40));
        assert_eq!(z.input_checks["game"].still(&[copy]), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A data folder with a library of one game, "z", saved the usual way.
    fn saved_library(name: &str) -> (PathBuf, Vec<u8>) {
        let d = std::env::temp_dir().join(format!("rl-lib-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let mut l = Library::default();
        l.installed.insert("z".into(), Installed { id: "z".into(), name: "Z".into(), tag: "v1".into(), path: d.join("Z"), ..Default::default() });
        l.settings.setup_done = true;
        l.save(&d).unwrap();
        let bytes = std::fs::read(d.join("library.json")).unwrap();
        (d, bytes)
    }

    fn set_aside_named(d: &Path, start: &str) -> Vec<PathBuf> {
        set_aside_libraries(d).into_iter().filter(|p| p.file_name().unwrap().to_string_lossy().starts_with(start)).collect()
    }

    #[cfg(unix)]
    fn mode(p: &Path, m: u32) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_library_is_set_aside_and_comes_back_once_it_reads() {
        let (d, _) = saved_library("unreadable");
        let file = d.join("library.json");
        mode(&file, 0o000);
        // Run as root, nothing is unreadable: there's nothing to test.
        if std::fs::read(&file).is_ok() {
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        let first = Library::load(&d);
        let aside = set_aside_named(&d, "library.unreadable-");
        assert!(first.installed.is_empty() && !file.exists() && aside.len() == 1, "{aside:?}");
        assert_eq!(first.unread_notice(&d), Some(serde_json::json!({ "kept": true, "file": aside[0] })));
        // The launcher reads its library more than once as it starts: a later read in the same
        // run still says where the list went.
        let second = Library::load(&d);
        assert_eq!(second.unread_notice(&d), first.unread_notice(&d));
        mode(&aside[0], 0o644);
        let again = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(again.installed["z"].tag, "v1");
        assert!(again.settings.setup_done);
        assert_eq!(again.unread_notice(&d), None);
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_library_that_cant_be_moved_is_never_saved_over() {
        let (d, bytes) = saved_library("stuck");
        let file = d.join("library.json");
        mode(&file, 0o000);
        mode(&d, 0o555);
        if std::fs::read(&file).is_ok() {
            mode(&d, 0o755);
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        let l = Library::load(&d);
        mode(&d, 0o755);
        let saved = l.save(&d);
        mode(&file, 0o644);
        let now = std::fs::read(&file).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert!(saved.is_err());
        assert_eq!(now, bytes);
        assert_eq!(l.unread_notice(&d), Some(serde_json::json!({ "kept": false, "file": file })));
    }

    // Another program holding library.json without letting anyone read or move it.
    #[cfg(windows)]
    #[test]
    fn a_library_held_by_another_program_is_never_saved_over() {
        use std::os::windows::fs::OpenOptionsExt;
        let (d, bytes) = saved_library("held");
        let file = d.join("library.json");
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
        let l = Library::load(&d);
        drop(held);
        let saved = l.save(&d);
        let now = std::fs::read(&file).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert!(saved.is_err());
        assert_eq!(now, bytes);
        assert_eq!(l.unread_notice(&d), Some(serde_json::json!({ "kept": false, "file": file })));
    }

    #[test]
    fn a_second_damaged_library_keeps_the_first_one_set_aside() {
        let (d, _) = saved_library("damaged-twice");
        std::fs::write(d.join("library.json"), b"{cut short").unwrap();
        Library::load(&d);
        std::fs::write(d.join("library.json"), b"{cut short again").unwrap();
        Library::load(&d);
        let mut kept: Vec<Vec<u8>> = set_aside_named(&d, "library.broken").iter().map(|p| std::fs::read(p).unwrap()).collect();
        kept.sort();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(kept, vec![b"{cut short".to_vec(), b"{cut short again".to_vec()]);
    }

    #[test]
    fn only_the_newest_damaged_copies_are_kept() {
        let (d, _) = saved_library("pruned");
        for day in 1..=7 {
            std::fs::write(d.join(format!("library.broken-2026-11-0{day}-120000.json")), b"{cut short").unwrap();
        }
        Library::load(&d);
        let kept: Vec<String> = set_aside_named(&d, "library.broken-").iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(kept, (3..=7).map(|day| format!("library.broken-2026-11-0{day}-120000.json")).collect::<Vec<_>>());
    }

    #[test]
    fn a_damaged_library_set_aside_comes_back_when_a_later_one_is_set_aside_too() {
        let (d, bytes) = saved_library("back-later");
        // A readable library an older launcher set aside, and a newer file that's damaged.
        std::fs::write(d.join("library.broken.json"), &bytes).unwrap();
        std::fs::write(d.join("library.json"), b"{cut short").unwrap();
        let l = Library::load(&d);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(l.installed["z"].tag, "v1");
    }

    /// A library from a test build of 0.95 Beta 4: an emulator a plugin brought, with a game added to it.
    const TEST_BUILD_LIBRARY: &[u8] = br#"{
        "installed": {
            "own-emu": {"id":"own-emu","name":"Emu","tag":"own","path":"/x/emu","input_placed":["bios/a.bin"],
                "player_games":[{"id":"gabc01","name":"Ember","file":"/roms/ember.iso","console":"ps2"}],
                "added_by":{"plugin":"emu","name":"Emu","kind":"emulator","no_reports":true,"consoles":["ps2"]}},
            "hopper": {"id":"hopper","name":"Hopper","tag":"v1","path":"/x/hopper","played_secs":60}
        },
        "other_files": [{"path":"/roms/ember.iso"}],
        "settings": {"library_dir":"/lib","setup_done":true}
    }"#;

    #[test]
    fn a_library_from_a_test_build_keeps_every_game() {
        let d = std::env::temp_dir().join(format!("rl-lib-test-build-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("library.json"), TEST_BUILD_LIBRARY).unwrap();
        let l = Library::load(&d);
        let set_aside = l.set_aside_to.clone();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(l.installed.keys().collect::<Vec<_>>(), ["hopper", "own-emu"]);
        assert_eq!(l.installed["hopper"].played_secs, 60);
        assert_eq!(l.settings.library_dir, PathBuf::from("/lib"));
        assert_eq!(set_aside, None, "it reads as it is");
    }

    #[test]
    fn a_bad_entry_never_takes_the_whole_library() {
        let d = std::env::temp_dir().join(format!("rl-lib2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        // One game with a field of the wrong kind, one fine, and a setting of the wrong kind.
        let f = br#"{"installed":{"a":{"id":"a","name":"A","tag":"v1","path":"/x/a","played_secs":"lots"},"b":{"id":"b","name":"B","tag":"v2","path":"/x/b"}},"settings":{"library_dir":"/lib","notify":"yes","setup_done":true}}"#;
        std::fs::write(d.join("library.json"), f).unwrap();
        let l = Library::load(&d);
        assert_eq!(l.installed.len(), 1);
        assert_eq!(l.installed["b"].tag, "v2");
        assert_eq!(l.settings.library_dir, PathBuf::from("/lib"));
        assert!(l.settings.setup_done);
        // Set aside by an older launcher, which then started empty: the games come back.
        std::fs::write(d.join("library.json"), br#"{"installed":{}}"#).unwrap();
        std::fs::write(d.join("library.broken.json"), br#"{"installed":{"c":{"id":"c","name":"C","tag":"v3","path":"/x/c"}},"settings":{"library_dir":"/lib","setup_done":true}}"#).unwrap();
        let l = Library::load(&d);
        assert_eq!(l.installed["c"].tag, "v3");
        assert!(l.settings.setup_done);
        assert!(!d.join("library.broken.json").exists() && d.join("library.recovered.json").is_file());
        assert_eq!(Library::load(&d).installed.len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn inside_a_folder() {
        assert!(inside(Path::new("/g/tst/rom/a.nds"), Path::new("/g/tst")));
        assert!(!inside(Path::new("/g/tst"), Path::new("/g/tst")));
        assert!(!inside(Path::new("/g/tst/../x.iso"), Path::new("/g/tst")));
        assert!(!inside(Path::new("/g/tst2/a.iso"), Path::new("/g/tst")));
    }

    #[cfg(windows)]
    #[test]
    fn inside_a_folder_typed_with_forward_slashes() {
        assert!(inside(Path::new("C:\\Games\\Hopper\\hopper.exe"), Path::new("C:/games")));
        assert!(!inside(Path::new("C:\\Games2\\hopper.exe"), Path::new("C:/Games")));
    }

    #[test]
    fn folder_names() {
        assert_eq!(folder_name("zelda64recomp"), "zelda64recomp");
        assert_eq!(folder_name("../x"), "---x");
        assert_eq!(folder_name("."), "game");
    }
}

/// A game's program as this system reads its path: on Linux or a Mac, backslashes become slashes,
/// and a path that repeats the game's own folder name (issn-windows/issn-windows/Game.exe, from a
/// layout that's since changed) is found where it is, when it's there.
pub fn unix_path(base: &Path, e: PathBuf) -> PathBuf {
    if cfg!(windows) || e.is_absolute() {
        return e;
    }
    let s = e.to_string_lossy();
    if !s.contains('\\') {
        return e;
    }
    let fixed = PathBuf::from(s.replace('\\', "/"));
    if base.join(&fixed).exists() {
        return fixed;
    }
    let own = base.file_name().map(|n| n.to_owned());
    let mut parts = fixed.components();
    if let (Some(first), Some(own)) = (parts.next(), own) {
        let rest: PathBuf = parts.collect();
        if first.as_os_str() == own.as_os_str() && base.join(&rest).exists() {
            return rest;
        }
    }
    fixed
}

#[cfg(test)]
mod mode_tests {
    use super::*;

    fn picked() -> Installed {
        Installed { exe: Some(PathBuf::from("bin/hopper.exe")), exe_rules: u8::MAX, ..Default::default() }
    }

    #[test]
    fn switching_who_sets_it_up_keeps_the_players_program() {
        let mut g = picked();
        g.mode = SetupMode::Own;
        assert!(g.player_sets_up());
        // Easy Setup on: only the mode changes; the pick is still there for coming back.
        g.mode = SetupMode::Easy;
        assert!(!g.player_sets_up());
        assert_eq!(g.exe, Some(PathBuf::from("bin/hopper.exe")));
        assert_eq!(g.exe_rules, u8::MAX);
    }

    #[test]
    fn an_installed_game_is_easy_setup_by_its_own_mode() {
        assert!(!Installed::default().player_sets_up());
    }

    #[test]
    fn the_mode_is_written_only_when_it_is_not_easy_setup() {
        let easy = serde_json::to_value(Installed::default()).unwrap();
        assert!(easy.get("mode").is_none());
        let own = serde_json::to_value(Installed { mode: SetupMode::Own, ..Default::default() }).unwrap();
        assert_eq!(own["mode"], "own");
    }
}

#[cfg(test)]
mod copy_check_tests {
    use super::*;

    #[test]
    fn a_copy_read_before_counts_only_while_it_is_the_same_file_unchanged() {
        let d = std::env::temp_dir().join(format!("rl-copy-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let nup = d.join("game.nup");
        std::fs::write(&nup, b"package").unwrap();
        let check = CopyCheck { files: vec![CheckFile::stamp(&nup).unwrap()], crc32: "e0f3ccfa".into() };
        assert_eq!(check.still(&[nup.clone()]), Some("e0f3ccfa"));
        // Another file, even with the same size and time.
        let other = d.join("other.nup");
        std::fs::write(&other, b"package").unwrap();
        assert_eq!(check.still(&[other]), None);
        // The same file, changed: read again.
        std::fs::write(&nup, b"a longer package").unwrap();
        assert_eq!(check.still(&[nup.clone()]), None);
        // Gone: nothing to go by.
        std::fs::remove_file(&nup).unwrap();
        assert_eq!(check.still(&[nup]), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_sheet_is_counted_by_its_data_tracks_not_by_the_cue() {
        // A .cue is checked through its data tracks: those are the files it remembers, so an
        // identical .cue in another folder doesn't bring its different track along.
        let d = std::env::temp_dir().join(format!("rl-copy-check-sheet-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let cue = d.join("game.cue");
        let track = d.join("game (Track 1).bin");
        std::fs::write(&cue, "FILE \"game (Track 1).bin\" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n").unwrap();
        std::fs::write(&track, b"disc bytes").unwrap();
        let check = CopyCheck { files: vec![CheckFile::stamp(&track).unwrap()], crc32: "1234abcd".into() };
        assert_eq!(check.still(&[track.clone()]), Some("1234abcd"));
        // The .cue alone wasn't read.
        assert_eq!(check.still(&[cue.clone()]), None);
        // Not the files it read: one more, or none.
        assert_eq!(check.still(&[track.clone(), cue]), None);
        assert_eq!(check.still(&[]), None);
        // The track changed: read again.
        std::fs::write(&track, b"disc bytes, damaged").unwrap();
        assert_eq!(check.still(&[track]), None);
        let _ = std::fs::remove_dir_all(&d);
    }
}
