//! Named Easy Setup inputs. Scope is discs/DLC/game files, keys picked per game, one shared key
//! type (wiiu.common-key), NVIDIA DLSS (nvidia.dlss, role runtime: a file the launcher fetches
//! itself, approved by the maintainer), and a file or folder only one project needs (role other),
//! passed to it unchecked. The launcher never manages, fetches, checks or keeps BIOS, firmware or
//! fonts across games: no new shared types.
use crate::{library::Installed, profile::{Check, Dump, Extra, GameCopy, Profile}};
use serde::{Deserialize, Deserializer, Serialize};
use std::{collections::{BTreeMap, BTreeSet}, fs, path::{Component, Path, PathBuf}};

/// One file or folder Easy Setup asks for. A field this launcher doesn't know is ignored, never a
/// reason to drop the whole manifest: a newer SDK's option must not break an older launcher.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Input {
    pub id: String,
    pub label: String,
    /// A line under the label in Easy Setup: where the player finds it, what it's for.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub help: String,
    /// game, disc, dlc, update, key, runtime (a file the launcher fetches itself: nvidia.dlss
    /// only) or other (a file or folder only this project needs, which it checks itself). Only
    /// affects grouping, never content verification.
    #[serde(default = "game_role")]
    pub role: String,
    #[serde(default)]
    pub optional: bool,
    #[serde(default)]
    pub shared: String,
    #[serde(default)]
    pub formats: Vec<Format>,
    /// Installation-relative file destination. Empty: pass {input:id} to start/prepare.
    #[serde(default)]
    pub destination: String,
    /// How to tell it's the right game (a file in it, an ID, a build ID): checked when it's picked.
    #[serde(default, skip_serializing_if = "Check::is_empty")]
    pub check: Check,
    /// Known good dumps: only an input with these is read whole on setup (CRC32, the verified badge).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dumps: Vec<Dump>,
    /// What the folder the game reads must hold once it's placed (`default.xex`, `Media`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contains: Vec<String>,
    /// A folder inside the game's folder it's placed in before each start (`.` for the game's own).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub into: String,
    /// The name a single file must have there.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// A disc image the launcher unpacks on setup: "xdvdfs" or "iso9660".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub extract: String,
    /// The one known file (an update): checked when it's picked.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sha256: String,
    /// Made from a manifest's `game` field, not written as an input:
    /// its label may be empty, as `game.label` could be.
    #[serde(skip)]
    pub lifted: bool,
}
fn game_role() -> String { "game".into() }

/// The Switch keys older files ask for as `shared`. They are a file the player picks for that game
/// now, like any other: nothing is kept for every game. Switch recomps take a .nup, which needs none.
pub const SWITCH_KEYS: [&str; 2] = ["switch.prod-keys", "switch.title-keys"];

/// A profile's inputs as written, with an older file's shared Switch keys read as a plain .keys
/// file input of that game, so every path after this sees one form.
pub fn read<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Input>, D::Error> {
    let mut inputs = Vec::<Input>::deserialize(d)?;
    inputs.iter_mut().for_each(Input::keys_per_game);
    Ok(inputs)
}

impl Input {
    fn keys_per_game(&mut self) {
        if self.role != "key" || !SWITCH_KEYS.contains(&self.shared.as_str()) {
            return;
        }
        self.shared.clear();
        if self.formats.is_empty() {
            self.formats = vec![Format { kind: "file".into(), extensions: vec!["keys".into()], ..Default::default() }];
        }
    }

    /// A file or folder the player picks for this game (not the shared Wii U key, not one the
    /// launcher fetches).
    pub fn picked(&self) -> bool {
        self.shared.is_empty() && self.role != "runtime"
    }

    /// The game itself, as the player picked it: its copy, a disc, its update or its DLC. A key, or
    /// a file only the setup step reads (role other: a program, firmware), is the player's own and
    /// used for more than this game, so Free Up Space never offers it.
    pub fn is_game_copy(&self) -> bool {
        self.picked() && matches!(self.role.as_str(), "game" | "disc" | "update" | "dlc")
    }

    fn takes(&self, kind: &str) -> bool {
        self.formats.iter().any(|f| f.kind == kind)
    }

    /// A file or folder of a kind it takes (a .nup when it takes .nup files, any folder when it
    /// takes folders). A pick that isn't one is never used, so it isn't kept either.
    pub fn fits(&self, path: &Path) -> bool {
        self.formats.iter().any(|f| matches(f, path))
    }

    // A saved folder can remain after a player moves or replaces the copy.
    // Leave the pick in the library so it works again when the file returns.
    fn matches_saved_folder(&self, path: &Path) -> bool {
        if self.check.file.is_empty() || !self.is_game_copy() || !path.is_dir() {
            return true;
        }
        crate::profile::folder_has_file(path, &self.check.file)
            && crate::profile::wrong_copy_id(&self.check, path).is_none()
    }

    /// `fits` for a path already known to be a file, told by its name alone: the scan offers a
    /// found file to every game, and asking the disk again for each one is slow on a network drive.
    pub fn takes_file_named(&self, path: &Path) -> bool {
        self.formats.iter().any(|f| file_named(f, path))
    }

    /// Why a pick that doesn't fit is turned away. The first line is a fixed text the window
    /// translates (app.js lists it), and the file kinds it takes go on the line after it.
    pub fn not_its_kind(&self) -> String {
        let extensions: Vec<String> = self.formats.iter().filter(|f| f.kind == "file").flat_map(|f| f.extensions.iter().map(|e| format!(".{}", e.trim_start_matches('.')))).collect();
        let head = match (extensions.is_empty(), self.takes("folder")) {
            (false, false) => "That isn't something this game reads. It takes one of these files:",
            (false, true) => "That isn't something this game reads. It takes a folder, or one of these files:",
            // Any file fits it, or only a folder does: a pick of another kind is turned away before
            // it gets here, so the general message is enough.
            _ => return "That file or folder isn't the kind this game asks for here.".into(),
        };
        format!("{head}\n{}", extensions.join(", "))
    }

    /// The disc a disc box takes, by its id: `disc1` to `discN` (docs/SETUP-INPUTS.md). None for
    /// any other input.
    pub fn disc(&self) -> Option<u32> {
        if self.role != "disc" {
            return None;
        }
        self.id.strip_prefix("disc")?.parse().ok().filter(|n| *n > 0)
    }

    /// Whether a copy goes in this box by its disc number. All discs of an Xbox 360 or GameCube
    /// set share one game ID, so the number the image carries is what keeps Disc 4 out of the
    /// Disc 1 box. A box or a copy with no number takes any disc, as before.
    pub fn takes_disc(&self, copy: &Path) -> Result<(), String> {
        let Some(want) = self.disc() else { return Ok(()) };
        match crate::roms::disc_number(copy) {
            Some(have) if have != want => Err(format!("This is Disc {have}. This box needs Disc {want}.")),
            _ => Ok(()),
        }
    }

    /// Its rules as the player's copy of the game: the same checks, unpacking and placing the
    /// `game` field always had, run by the same code.
    pub fn as_copy(&self) -> GameCopy {
        let kind = match (self.takes("file"), self.takes("folder")) {
            (true, true) => "iso_or_folder",
            (false, true) => "folder",
            _ => "iso",
        };
        GameCopy {
            kind: kind.into(),
            label: self.label.clone(),
            check: self.check.clone(),
            dumps: self.dumps.clone(),
            into: self.into.clone(),
            name: self.name.clone(),
            extract: self.extract.clone(),
            contains: self.contains.clone(),
            update: None,
            takes_extras: self.role != "game",
        }
    }

    /// Its rules as the game's update (role update): put in its folder under its name, and checked
    /// by its SHA-256 or its name, as `game.update` always was.
    pub fn as_extra(&self) -> Extra {
        let accepts = match (self.takes("file"), self.takes("folder")) {
            (true, true) => "file or folder",
            (false, true) => "folder",
            _ => "file",
        };
        Extra { into: self.into.clone(), label: self.label.clone(), accepts: accepts.into(), optional: self.optional, name: self.name.clone(), sha256: self.sha256.clone() }
    }

    /// Already where the game reads it (put there by the player, or placed before): an update in
    /// its folder under its name, a copy whose folder holds what `contains` names. Then it doesn't
    /// have to be picked.
    pub fn in_place(&self, install: &Path) -> Option<PathBuf> {
        if self.into.trim().is_empty() || install.as_os_str().is_empty() {
            return None;
        }
        if self.role == "update" {
            return self.as_extra().in_place(install);
        }
        crate::profile::in_place(&self.as_copy(), install)
    }

    /// The input `game` becomes: id `game`, its kind as formats, every rule kept.
    pub fn from_copy(g: &GameCopy) -> Input {
        let formats = match g.kind.as_str() {
            "folder" => vec![Format::of("folder")],
            "iso_or_folder" => vec![Format::of("file"), Format::of("folder")],
            _ => vec![Format::of("file")],
        };
        Input {
            id: "game".into(),
            label: g.label.clone(),
            role: "game".into(),
            formats,
            check: g.check.clone(),
            dumps: g.dumps.clone(),
            contains: g.contains.clone(),
            into: g.into.clone(),
            name: g.name.clone(),
            extract: g.extract.clone(),
            lifted: true,
            ..Default::default()
        }
    }

    /// The input `game.update` becomes: id `update`, role update.
    pub fn from_extra(x: &Extra) -> Input {
        let formats = match (x.wants_file(), x.wants_folder()) {
            (true, true) => vec![Format::of("file"), Format::of("folder")],
            (false, true) => vec![Format::of("folder")],
            _ => vec![Format::of("file")],
        };
        Input {
            id: "update".into(),
            label: x.label.clone(),
            role: "update".into(),
            optional: x.optional,
            formats,
            into: x.into.clone(),
            name: x.name.clone(),
            sha256: x.sha256.clone(),
            lifted: true,
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Format {
    /// file or folder; a file format may constrain extensions, without claiming encryption.
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    /// IDs of inputs in this profile (any role, required or optional) shown only while a file of
    /// this format is picked in a row that is shown itself.
    #[serde(default)]
    pub requires: Vec<String>,
}

impl Format {
    fn of(kind: &str) -> Format {
        Format { kind: kind.into(), ..Default::default() }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub id: String,
    pub label: String,
    pub help: String,
    pub role: String,
    pub optional: bool,
    pub shared: String,
    pub active: bool,
    pub path: Option<PathBuf>,
    pub file: bool,
    pub folder: bool,
    pub extensions: Vec<String>,
    /// A file the launcher fetches itself (NVIDIA DLSS): no file to choose.
    pub runtime: bool,
    /// Turned off for this game by the player.
    pub off: bool,
    /// The game's release has its own file at the destination: that one is used, never replaced.
    pub ships: bool,
    /// Not picked, and the player's .nup holds it (its update, its DLC): nothing to choose, its
    /// {input:...} arguments are left out, and the project's setup reads it from the .nup (held).
    pub included: bool,
}

const ROLES: [&str; 7] = ["game", "disc", "dlc", "update", "key", "runtime", "other"];

/// The roles an input can have (the schema lists the same ones).
pub fn roles() -> &'static [&'static str] {
    &ROLES
}

/// A shared type or role this launcher knows.
fn known(i: &Input) -> bool {
    ROLES.contains(&i.role.as_str()) && (i.shared.is_empty() || key_name(&i.shared).is_some() || i.shared == crate::dlss::SHARED)
}

/// What this launcher can't or won't use, taken out before anything else reads the profile: an
/// optional input with a shared type or role it doesn't know (newer than this launcher), and DLSS
/// on a PC it doesn't apply to. Their {input:...} arguments are left out. A required input it
/// doesn't know stays, and fails validate as before.
pub fn prepare(p: &mut Profile, dlss_applies: bool) {
    let skip: Vec<String> = p.inputs.iter().filter(|i| i.optional && (!known(i) || i.shared == crate::dlss::SHARED && !dlss_applies)).map(|i| i.id.clone()).collect();
    for id in &skip {
        static SAID: std::sync::Mutex<Option<BTreeSet<String>>> = std::sync::Mutex::new(None);
        let i = p.inputs.iter().find(|i| &i.id == id).cloned().unwrap_or_default();
        if !known(&i) && SAID.lock().unwrap().get_or_insert_with(BTreeSet::new).insert(format!("{}|{}", i.shared, i.role)) {
            crate::trail::note(format!("Setup: an optional input this launcher doesn't know ({} {}) is skipped", i.role, i.shared));
        }
    }
    leave_out(p, &skip);
}

/// Takes inputs out of a profile for this run (newer than this launcher, another game's, gone
/// with Free Up Space). Every place that drops an input goes through here, so a format that
/// requires one asks for it no more instead of naming an input that isn't there, and its
/// {input:...} arguments are left out instead of read as misspelled.
pub fn leave_out(p: &mut Profile, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    p.inputs.retain(|i| !ids.contains(&i.id));
    for f in p.inputs.iter_mut().flat_map(|i| i.formats.iter_mut()) {
        f.requires.retain(|id| !ids.contains(id));
    }
    p.input_paths.retain(|k, _| !ids.contains(k));
    p.skipped_inputs.extend(ids.iter().filter(|id| !p.skipped_inputs.contains(id)).cloned().collect::<Vec<_>>());
}

/// The file name of a shared key type the launcher keeps once for every game.
pub fn key_name(shared: &str) -> Option<&'static str> {
    match shared {
        "wiiu.common-key" => Some("common.key"),
        _ => None,
    }
}
fn key_path(dir: &Path, shared: &str) -> Option<PathBuf> {
    Some(dir.join("shared-keys").join(shared).join(key_name(shared)?))
}
fn id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
/// Managed inputs are not save data, including a secret staged under a custom filename.
pub fn excluded(g: &Installed, path: &Path) -> bool {
    g.input_staged.values().filter(|s| relative(s)).any(|s| {
        let target = g.path.join(s);
        target == path || target.canonicalize().ok().zip(path.canonicalize().ok()).is_some_and(|(a, b)| a == b)
    }) || path.file_name().and_then(|s| s.to_str()).is_some_and(|s| ["prod.keys", "title.keys", "common.key"].iter().any(|n| s.eq_ignore_ascii_case(n)))
}
pub fn relative(s: &str) -> bool {
    !s.is_empty() && !s.contains(['\\', ':', '{', '}']) && Path::new(s).components().all(|c| matches!(c, Component::Normal(_)))
        && !s.split('/').any(|c| c.is_empty() || c == "." || c == "..")
}

pub fn validate(p: &Profile) -> Result<(), String> {
    if p.inputs.len() > 32 { return Err("A profile can declare at most 32 setup inputs.".into()); }
    let mut ids = BTreeSet::new();
    let mut destinations = BTreeSet::new();
    let mut shares = BTreeSet::new();
    for i in p.inputs.iter().filter(|i| !(i.optional && !known(i))) {
        let dlss = i.shared == crate::dlss::SHARED;
        if !i.shared.is_empty() && i.optional && !dlss { return Err("Shared key requirements must be required or conditional, not optional features.".into()); }
        if !id_ok(&i.id) || ["game", "legacy-update"].contains(&i.id.as_str()) && p.game.is_some() || !ids.insert(&i.id) || i.label.trim().is_empty() && !i.lifted {
            return Err("Setup inputs need unique IDs and a label; game is reserved when the legacy game field is used.".into());
        }
        if !ROLES.contains(&i.role.as_str()) { return Err("Unknown setup input role.".into()); }
        // NVIDIA DLSS: role runtime (a file the launcher fetches itself), no formats, may be optional.
        if dlss && (i.role != "runtime" || !i.formats.is_empty() || !shares.insert(&i.shared)) {
            return Err("nvidia.dlss uses role runtime, no formats, and is declared once.".into());
        }
        if i.role == "runtime" && !dlss { return Err("The runtime role is only for nvidia.dlss.".into()); }
        if !dlss && !i.shared.is_empty() && (key_name(&i.shared).is_none() || i.role != "key" || !shares.insert(&i.shared)) {
            return Err("Shared setup inputs support only wiiu.common-key and nvidia.dlss, once each. Switch keys are a file input of role key.".into());
        }
        if i.shared.is_empty() && i.formats.is_empty() { return Err("A game input must declare its accepted formats.".into()); }
        if !i.check.mac_bundle_ids.is_empty()
            && (i.role != "game" || !i.takes("folder") || i.takes("file")
                || i.check.mac_bundle_ids.iter().any(|id| {
                    id.is_empty() || !id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
                })) {
            return Err("mac_bundle_ids needs a folder-only game input and valid bundle IDs.".into());
        }
        // The project checks it, not the launcher: nothing that reads, unpacks or compares it. Its
        // formats can name requires, as any input's can.
        let checked = !i.check.is_empty() || !i.dumps.is_empty() || !i.extract.is_empty() || !i.sha256.is_empty() || !i.contains.is_empty();
        if i.role == "other" && checked {
            return Err("An input with role other is passed unchecked: no check, dumps, extract, sha256 or contains.".into());
        }
        if !i.destination.is_empty() && (!relative(&i.destination) || !destinations.insert(i.destination.to_ascii_lowercase())) {
            return Err("Input destinations must be unique files inside the installation.".into());
        }
        for f in &i.formats {
            if !["file", "folder"].contains(&f.kind.as_str()) || f.kind == "folder" && (!f.extensions.is_empty() || !i.destination.is_empty())
                || f.extensions.iter().any(|e| e.is_empty() || !e.bytes().all(|b| b.is_ascii_alphanumeric())) {
                return Err("Invalid setup input format. Folders are passed by path, not copied into the installation.".into());
            }
            if !i.shared.is_empty() { return Err("Shared key inputs do not declare formats.".into()); }
        }
        let mut extensions = BTreeSet::new();
        let files: Vec<_> = i.formats.iter().filter(|f| f.kind == "file").collect();
        if files.len() > 1 && files.iter().any(|f| f.extensions.is_empty()) || files.iter().flat_map(|f| &f.extensions).any(|e| !extensions.insert(e.to_ascii_lowercase())) {
            return Err("File formats cannot overlap; each extension must have one dependency rule.".into());
        }
    }
    for i in &p.inputs {
        for f in &i.formats {
            for dep in &f.requires {
                // Any input, required or optional: requires only says when it's shown.
                if !p.inputs.iter().any(|k| &k.id == dep) {
                    return Err("Format dependencies must name an input in this profile.".into());
                }
            }
        }
    }
    if goes_round(p) { return Err("An input can't require itself, directly or through another input.".into()); }
    // The copy is picked first: a copy only shown once another row is picked could never be reached.
    let main = p.main_input().map(|m| m.id.as_str());
    if p.inputs.iter().flat_map(|i| &i.formats).any(|f| f.requires.iter().any(|id| Some(id.as_str()) == main)) {
        return Err("Format dependencies can't name the game's copy: it's always asked for.".into());
    }
    let declarations: BTreeSet<_> = p.inputs.iter().map(|i| i.id.as_str()).chain(p.skipped_inputs.iter().map(String::as_str)).collect();
    let mut texts: Vec<&str> = p.start.iter().flat_map(|s| s.args.iter().chain(s.env.values()).map(String::as_str)).collect();
    texts.extend(p.prepare.iter().flat_map(|pr| pr.args.iter().map(String::as_str)));
    // A game's own args are filled too, so a misspelled id there is caught like one in start.args.
    let games = crate::games::of(p.games.as_ref(), &serde_json::Value::Null);
    texts.extend(games.iter().flat_map(|g| g.args.iter().map(String::as_str)));
    let takes = p.player_games.as_ref().and_then(|v| crate::player_games::read(v).ok());
    texts.extend(takes.iter().flat_map(|t| t.args.iter().map(String::as_str)));
    for text in texts {
        for suffix in text.split("{input:").skip(1) {
            let id = suffix.split_once('}').map(|(id, _)| id).ok_or("Unclosed input placeholder.")?;
            if !declarations.contains(id) { return Err(format!("Unknown input placeholder: {id}.")); }
        }
    }
    Ok(())
}

fn matches(f: &Format, path: &Path) -> bool {
    if path.is_dir() { return f.kind == "folder"; }
    path.is_file() && file_named(f, path)
}
/// A file format that takes this file by its name: any file, or one of the types it lists.
fn file_named(f: &Format, path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    f.kind == "file" && (f.extensions.is_empty() || f.extensions.iter().any(|x| x.eq_ignore_ascii_case(ext)))
}
pub(crate) fn selected<'a>(i: &Input, g: &'a Installed) -> Option<&'a PathBuf> {
    g.setup_inputs.get(&i.id).filter(|p| i.fits(p) && i.matches_saved_folder(p))
}
/// What the player's copy holds besides the base game, when the game input takes a .nup (by its
/// extension, or by `check.nup_build_id`) and the copy is one: a project that takes a .nup reads
/// its titles itself. Read from the package's title table only, never by its name.
fn held(p: &Profile, g: &Installed) -> Option<crate::nup::Contents> {
    let main = p.main_input()?;
    let by_extension = main.formats.iter().any(|f| f.kind == "file" && f.extensions.iter().any(|e| e.eq_ignore_ascii_case("nup")));
    if !by_extension && main.check.nup_build_id.is_empty() {
        return None;
    }
    let copy = main_path(p, g)?;
    if !copy.is_file() {
        return None;
    }
    let held = crate::nup::contents_of_package(&copy)?;
    note_held(&copy, &held);
    Some(held)
}

/// What a .nup holds, in the trail once per package and contents. The update's version is the
/// table's title version (393216, not the 2.0.2 players know), so it's for reading a log only.
fn note_held(copy: &Path, held: &crate::nup::Contents) {
    static SAID: std::sync::Mutex<Option<BTreeSet<String>>> = std::sync::Mutex::new(None);
    let line = format!("Setup: {} holds title {:016x}, update version {:?}, {} DLC", copy.display(), held.base, held.update, held.dlc);
    if SAID.lock().unwrap().get_or_insert_with(BTreeSet::new).insert(line.clone()) {
        crate::trail::note(line);
    }
}

/// Whether the .nup holds this row's file, so it isn't asked for. Never for a row the launcher places in the game's folder or checks against one
/// known file (`into`, `destination`, `name`, `sha256`): the game reads that file, not the .nup.
/// DLC only when the .nup has at least as many DLC titles as the profile has DLC rows: with fewer,
/// which ones it holds can't be told from the table.
fn from_nup(i: &Input, held: &crate::nup::Contents, dlc_rows: usize) -> bool {
    let own_file = !i.into.trim().is_empty() || !i.destination.is_empty() || !i.name.is_empty() || !i.sha256.is_empty();
    if !i.picked() || own_file {
        return false;
    }
    match i.role.as_str() {
        "update" => held.update.is_some(),
        "dlc" => held.dlc > 0 && held.dlc >= dlc_rows,
        _ => false,
    }
}
/// What a format of this input names in `requires`, any of its formats.
fn named_by<'a>(p: &'a Profile, id: &str) -> Vec<&'a str> {
    p.inputs.iter().filter(|i| i.id == id).flat_map(|i| &i.formats).flat_map(|f| f.requires.iter().map(String::as_str)).collect()
}

/// An input that asks for itself, directly or through others (A requires B requires A): it would
/// never settle whether it's shown.
fn goes_round(p: &Profile) -> bool {
    p.inputs.iter().any(|start| {
        let mut seen = BTreeSet::new();
        let mut todo = named_by(p, &start.id);
        while let Some(id) = todo.pop() {
            if id == start.id { return true; }
            if seen.insert(id) { todo.extend(named_by(p, id)); }
        }
        false
    })
}

// Resolve a named folder only once while building the rows, including their dependencies.
fn picks<'p, 'g>(p: &'p Profile, g: &'g Installed) -> BTreeMap<&'p str, &'g PathBuf> {
    p.inputs.iter().filter_map(|i| Some((i.id.as_str(), selected(i, g)?))).collect()
}

fn picked_formats<'a>(i: &'a Input, picks: &BTreeMap<&str, &PathBuf>) -> Vec<&'a Format> {
    let Some(path) = picks.get(i.id.as_str()) else { return vec![] };
    i.formats.iter().filter(|f| matches(f, path)).collect()
}

/// The inputs that count now (Row::active). One no format names always counts. One a format names
/// counts while a file of that format is picked in an input that counts itself, any input, not
/// only the game's: an optional firmware folder can ask for the keys. Worked out from the ones
/// that always count, outward, so a file left picked in an input nothing asks for any more asks
/// for nothing either. validate refuses cycles, so this ends.
/// The caller supplies each input's `formats`.
fn counted_with<'a>(p: &'a Profile, formats: &dyn Fn(&'a Input) -> Vec<&'a Format>) -> BTreeSet<&'a str> {
    let referenced: BTreeSet<&str> = p.inputs.iter().flat_map(|i| &i.formats).flat_map(|f| f.requires.iter().map(String::as_str)).collect();
    let mut counted: BTreeSet<&str> = p.inputs.iter().map(|i| i.id.as_str()).filter(|id| !referenced.contains(id)).collect();
    loop {
        let sources = p.inputs.iter().filter(|i| counted.contains(i.id.as_str()));
        let asked: Vec<&str> = sources.flat_map(|i| formats(i)).flat_map(|f| f.requires.iter().map(String::as_str)).collect();
        let before = counted.len();
        counted.extend(asked);
        if counted.len() == before { return counted; }
    }
}

/// The inputs that count once the game's copy (`main`) is gone. Which ones it asked for went by its
/// format, now told only by the name still picked, or not at all (Free Up Space forgets it): an
/// input counts when every format the copy can have had asks for it.
fn counted_without_copy<'a>(p: &'a Profile, g: &Installed, main: &'a Input) -> BTreeSet<&'a str> {
    let name = g.setup_inputs.get(&main.id);
    let named: Vec<&Format> = main.formats.iter().filter(|f| !f.extensions.is_empty() && name.is_some_and(|n| file_named(f, n))).collect();
    let possible = if named.is_empty() { main.formats.iter().collect() } else { named };
    let picks = picks(p, g);
    let with = |copy: &'a Format| counted_with(p, &|i| if i.id == main.id { vec![copy] } else { picked_formats(i, &picks) });
    possible.into_iter().map(with).reduce(|a, b| &a & &b).unwrap_or_default()
}

/// Takes out of `run`, the profile without the game's copy, the files that are missing and that the
/// copy may never have asked for (title.keys, which only an .nsp needs). With the copy gone nothing
/// names them in `requires` any more, so they'd be asked for as if every copy needed them. `p` is
/// the whole profile. With the copy there, nothing is taken out.
pub fn leave_out_unasked(run: &mut Profile, p: &Profile, g: &Installed, dir: &Path) -> Result<(), String> {
    let Some(main) = p.main_input().filter(|_| main_path(p, g).is_none()) else { return Ok(()) };
    let asked = counted_without_copy(p, g, main);
    let missing = rows(run, g, dir)?.into_iter().filter(|r| r.path.is_none() && !r.runtime);
    let unasked: Vec<String> = missing.map(|r| r.id).filter(|id| !asked.contains(id.as_str())).collect();
    leave_out(run, &unasked);
    Ok(())
}

pub fn rows(p: &Profile, g: &Installed, dir: &Path) -> Result<Vec<Row>, String> {
    validate(p)?;
    let held = held(p, g);
    let dlc_rows = p.inputs.iter().filter(|i| i.role == "dlc" && i.picked()).count();
    let picks = picks(p, g);
    let counted = counted_with(p, &|i| picked_formats(i, &picks));
    Ok(p.inputs.iter().map(|i| {
        let active = counted.contains(i.id.as_str());
        let runtime = i.role == "runtime";
        let off = runtime && g.runtime_off.contains(&i.id);
        // The game's release has its own file there (not the launcher's copy): it's used as it is.
        let ships = runtime && !i.destination.is_empty() && g.input_staged.get(&i.id) != Some(&i.destination) && g.path.join(&i.destination).is_file();
        let path = if runtime { (!off && !ships).then(|| crate::dlss::current(dir)).flatten() }
            else if i.shared.is_empty() { picks.get(i.id.as_str()).copied().cloned().or_else(|| i.in_place(&g.path)) } else if active { key_path(dir, &i.shared).filter(|p| p.is_file()) } else { None };
        // A file picked for it wins over the one in the .nup.
        let in_nup = if path.is_none() { held.as_ref().is_some_and(|h| from_nup(i, h, dlc_rows)) } else { false };
        Row { id: i.id.clone(), label: i.label.clone(), help: i.help.clone(), role: i.role.clone(), optional: i.optional, shared: i.shared.clone(), active, path,
            file: !runtime && (!i.shared.is_empty() || i.formats.iter().any(|f| f.kind == "file")), folder: i.formats.iter().any(|f| f.kind == "folder"),
            extensions: i.formats.iter().flat_map(|f| f.extensions.clone()).collect(), runtime, off, ships,
            included: in_nup }
    }).collect())
}
pub fn resolve(p: &Profile, g: &Installed, dir: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut paths = BTreeMap::new();
    for r in rows(p, g, dir)?.into_iter().filter(|r| r.active) {
        if let Some(path) = r.path { paths.insert(r.id, path); }
        else if !r.optional && !r.runtime && !r.included { return Err(format!("Choose {} before continuing.", r.label)); }
    }
    Ok(paths)
}
/// The file the player picked for an input, while it's there.
pub fn picked(g: &Installed, id: &str) -> Option<PathBuf> {
    g.setup_inputs.get(id).filter(|p| p.exists()).cloned()
}
/// The player's copy of the game (the main input's file): picked and there, or already where the
/// game reads it. What `{game}` fills in with.
pub fn main_path(p: &Profile, g: &Installed) -> Option<PathBuf> {
    let main = p.main_input()?;
    selected(main, g).cloned().or_else(|| main.in_place(&g.path))
}
/// The files `{input:<id>}` fills in with. The main one is the file the game is given for the
/// player's copy, as `{game}` is: a .cue's first data track unless its label names .cue.
pub fn available(p: &Profile, g: &Installed, dir: &Path) -> BTreeMap<String, PathBuf> {
    let mut paths: BTreeMap<String, PathBuf> = rows(p, g, dir).unwrap_or_default().into_iter().filter(|r| r.active).filter_map(|r| Some((r.id, r.path?))).collect();
    let main = p.main_input().map(|i| i.id.clone());
    if let Some(x) = main.and_then(|m| paths.get_mut(&m)) {
        *x = p.handed(Some(x.as_path())).unwrap_or_else(|| x.clone());
    }
    paths
}

pub fn expand(t: &str, paths: &BTreeMap<String, PathBuf>, wine: bool) -> String {
    let mut text = t.to_string();
    for (id, path) in paths {
        let value = path.to_string_lossy();
        let value = if wine { crate::profile::wine_path(&value) } else { value.to_string() };
        text = text.replace(&format!("{{input:{id}}}"), &value);
    }
    text
}
pub fn arguments(args: &[String], paths: &BTreeMap<String, PathBuf>, wine: bool) -> Vec<String> {
    args.iter().filter_map(|a| {
        let expanded = expand(a, paths, wine);
        (!expanded.contains("{input:")).then_some(expanded)
    }).collect()
}

pub fn remove_key(p: &Profile, g: &Installed, dir: &Path, input: &str) -> Result<(), String> {
    validate(p)?;
    let i = p.inputs.iter().find(|i| i.id == input && !i.shared.is_empty()).ok_or("Unknown shared key input.")?;
    let path = key_path(dir, &i.shared).ok_or("Unsupported shared key type.")?;
    if path.exists() { fs::remove_file(path).map_err(|_| "Couldn't remove the shared keys file.")?; }
    // Also remove this project's managed delivery copy. Other projects cannot use their old
    // copy through this API: missing central keys invalidate their readiness before launch.
    if let Some(rel) = g.input_staged.get(input) {
        let target = destination(&g.path, rel)?;
        if target.is_file() { fs::remove_file(target).map_err(|_| "Couldn't remove the game's keys copy.")?; }
    }
    Ok(())
}

/// Only validates shape; the game's own setup tells whether the key works. Wii U's common key is
/// the one shared key type: 16 bytes, or 32 hexadecimal digits.
fn check_key(shared: &str, bytes: &[u8]) -> Result<(), String> {
    if shared != "wiiu.common-key" { return Err("Unsupported shared key type.".into()); }
    if bytes.len() == 16 { return Ok(()); }
    let text = std::str::from_utf8(bytes).map_err(|_| "That isn't a supported keys file.")?;
    if text.trim().len() == 32 && text.trim().bytes().all(|b| b.is_ascii_hexdigit()) { Ok(()) } else { Err("The common key must be 16 bytes or 32 hexadecimal digits.".into()) }
}
pub fn import_key(dir: &Path, shared: &str, source: &Path) -> Result<(), String> {
    let target = key_path(dir, shared).ok_or("Unsupported shared key type.")?;
    if !source.is_file() || source.metadata().map_err(|_| "Couldn't read that keys file.")?.len() > 1024 * 1024 { return Err("Choose a keys file smaller than 1 MB.".into()); }
    let bytes = fs::read(source).map_err(|_| "Couldn't read that keys file.")?;
    check_key(shared, &bytes)?;
    let parent = target.parent().ok_or("Invalid key destination.")?;
    fs::create_dir_all(parent).map_err(|_| "Couldn't create the private keys folder.")?;
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).map_err(|_| "Couldn't protect the keys folder.")?;
    }
    // Private copy, never a link to a user's original or another project's writable file.
    crate::secret::write_private(&target, &bytes).map_err(|_| "Couldn't store that keys file.".to_string())
}

/// Never follow a manifest destination through a symlink/junction outside the install.
fn destination(install: &Path, rel: &str) -> Result<PathBuf, String> {
    if !relative(rel) { return Err("Input destination must be inside the installation.".into()); }
    let root = install.canonicalize().map_err(|_| "Installation folder is missing.")?;
    let target = install.join(rel);
    let mut parent = target.parent().ok_or("Invalid input destination.")?.to_path_buf();
    while !parent.exists() { parent = parent.parent().ok_or("Invalid input destination.")?.to_path_buf(); }
    if !parent.canonicalize().map_err(|_| "Couldn't check input destination.")?.starts_with(&root) { return Err("Input destination leaves the installation.".into()); }
    Ok(target)
}
/// Files this big (disc images) are placed as a hard link when they can be; smaller ones (DLC,
/// small data files a game might write to) are always copied.
pub const LINK_AT_LEAST: u64 = 512 * 1024 * 1024;

pub fn stage(p: &Profile, g: &mut Installed, dir: &Path) -> Result<(), String> {
    stage_cancellable(p, g, dir, &|| false)
}
pub fn stage_cancellable(p: &Profile, g: &mut Installed, dir: &Path, stopped: &dyn Fn() -> bool) -> Result<(), String> {
    let paths = resolve(p, g, dir)?;
    // Optional files removed in the picker must not remain active in the game's folder.
    let obsolete: Vec<_> = g.input_staged.iter().filter(|(id, rel)| !p.inputs.iter().any(|i| &i.id == *id && &i.destination == *rel && paths.contains_key(&i.id))).map(|(k, v)| (k.clone(), v.clone())).collect();
    for (id, rel) in obsolete {
        let target = destination(&g.path, &rel)?;
        if target.symlink_metadata().is_ok() {
            if !target.is_file() { return Err("A managed input destination isn't a file.".into()); }
            fs::remove_file(target).map_err(|_| "Couldn't remove an unused managed input file.")?;
        }
        g.input_staged.remove(&id);
        g.input_stamps.remove(&id);
    }
    for i in &p.inputs {
        if stopped() { return Err("Stopped.".into()); }
        let Some(source) = paths.get(&i.id).filter(|_| !i.destination.is_empty()) else { continue };
        let target = destination(&g.path, &i.destination)?;
        if !source.is_file() { return Err("Only files can have an installation destination.".into()); }
        if source.canonicalize().ok() == target.canonicalize().ok() { continue; }
        // A DLSS file the game ships itself is never replaced.
        if i.role == "runtime" && target.symlink_metadata().is_ok() && g.input_staged.get(&i.id) != Some(&i.destination) { continue; }
        if target.symlink_metadata().is_ok() && g.input_staged.get(&i.id) != Some(&i.destination) { return Err(format!("{} already exists in the installation. Move it aside before setup.", i.destination)); }
        let metadata = source.metadata().map_err(|_| "Couldn't read the selected file.")?;
        let stamp = format!("{}|{}|{:?}", source.display(), metadata.len(), metadata.modified().ok());
        if (i.shared.is_empty() || i.role == "runtime") && g.input_stamps.get(&i.id) == Some(&stamp) && target.metadata().is_ok_and(|m| m.is_file() && m.len() == metadata.len()) { continue; }
        fs::create_dir_all(target.parent().unwrap()).map_err(|_| "Couldn't create the input folder.")?;
        // Recheck after directory creation, including existing destination symlinks.
        destination(&g.path, &i.destination)?;
        if target.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink() || m.is_dir()) { return Err("Input destination isn't a regular file.".into()); }
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let temp = target.parent().unwrap().join(format!(".recomplauncher-input-{}-{}", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        // A hard link shares the player's file itself: a game writing to it would change their
        // original. Only big disc images (read, never written) are linked; anything smaller is
        // copied.
        // DLSS is read, never written: linked like game files where it can be.
        let link_ok = metadata.len() >= LINK_AT_LEAST || i.role == "runtime";
        // Keys, picked for this game or shared, are a private copy only this user can read.
        let result = if i.role != "key" {
            (if link_ok { fs::hard_link(source, &temp) } else { Err(std::io::Error::other("copy")) }).or_else(|_| {
                use std::io::{Read, Write};
                let mut src = fs::File::open(source)?;
                let mut dst = fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
                let mut buffer = vec![0; 1024 * 1024];
                loop {
                    if stopped() { return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "Stopped")); }
                    let n = src.read(&mut buffer)?;
                    if n == 0 { break; }
                    dst.write_all(&buffer[..n])?;
                }
                dst.sync_all()
            })
        } else { fs::read(source).and_then(|b| crate::secret::write_private(&temp, &b)) };
        if result.is_err() || stopped() { let _ = fs::remove_file(&temp); }
        result.map_err(|_| format!("Couldn't place {} in the game's folder.", i.label))?;
        if stopped() { return Err("Stopped.".into()); }
        if target.exists() { fs::remove_file(&target).map_err(|_| "Couldn't replace the managed input file.")?; }
        fs::rename(&temp, &target).map_err(|_| "Couldn't finish placing the input file.")?;
        g.input_staged.insert(i.id.clone(), i.destination.clone());
        g.input_stamps.insert(i.id.clone(), stamp);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_folder_needs_its_named_file_on_each_play() {
        let p: Profile = serde_json::from_value(serde_json::json!({
            "inputs": [{"id": "game", "label": "Your game", "formats": [{"type": "folder"}],
                        "check": {"file": "default.xex", "ids": ["545407EE"]}}],
            "start": {"program": ["game.exe"], "args": ["{input:game}"]}
        })).unwrap();
        let d = std::env::temp_dir().join(format!("rl-inputs-folder-{}", std::process::id()));
        fs::create_dir(&d).unwrap();
        let file = d.join("Default.XEX");
        let mut g = Installed::default();
        g.setup_inputs.insert("game".into(), d.clone());
        let needs = p.main_copy().unwrap();
        let check = |ready: bool| {
            assert_eq!(crate::profile::check_copy(&needs, &d).is_ok(), ready);
            assert_eq!(resolve(&p, &g, &d).is_ok(), ready);
            assert_eq!(main_path(&p, &g).is_some(), ready);
            assert_eq!(available(&p, &g, &d).contains_key("game"), ready);
        };
        let header = |title| crate::roms::tests::xex_disc_of(title, 1, 1);
        fs::write(&file, header(0x5454_07EE)).unwrap();
        check(true);
        fs::write(&file, header(0x4541_07EC)).unwrap();
        check(false);
        fs::remove_file(&file).unwrap();
        check(false);
        fs::create_dir(&file).unwrap();
        check(false);
        fs::remove_dir(&file).unwrap();
        // Unknown IDs still go to the project for verification.
        fs::write(&file, b"restored").unwrap();
        check(true);
        fs::remove_file(&file).unwrap();
        fs::remove_dir(&d).unwrap();
        fs::write(&d, b"regular file").unwrap();
        check(false);
        fs::remove_file(&d).unwrap();
    }

    #[test]
    fn a_missing_game_folder_file_does_not_keep_asking_for_its_other_inputs() {
        let p: Profile = serde_json::from_value(serde_json::json!({
            "inputs": [
                {"id":"game", "label":"Your game", "formats":[{"type":"folder", "requires":["extra"]}],
                 "check":{"file":"data.bin"}},
                {"id":"extra", "label":"Extra data", "role":"other", "formats":[{"type":"file"}]}
            ],
            "start":{"program":["game.exe"], "args":["{game}"]}
        })).unwrap();
        let d = std::env::temp_dir().join(format!("rl-picks-folder-{}", std::process::id()));
        fs::create_dir(&d).unwrap();
        let file = d.join("data.bin");
        let mut g = Installed::default();
        g.setup_inputs.insert("game".into(), d.clone());
        assert!(!rows(&p, &g, &d).unwrap()[1].active);
        fs::write(&file, []).unwrap();
        assert!(rows(&p, &g, &d).unwrap()[1].active);
        fs::remove_file(&file).unwrap();
        fs::remove_dir(&d).unwrap();
    }

    fn dlss_profile(optional: bool, extra: serde_json::Value) -> Profile {
        let mut v = serde_json::json!({ "start": { "program": ["game.exe"], "args": ["--fullscreen", "--dlss={input:dlss}"] }, "inputs": [
            { "id": "dlss", "label": "NVIDIA DLSS", "role": "runtime", "shared": "nvidia.dlss", "optional": optional, "destination": "nvngx_dlss.dll" }
        ]});
        if let Some(o) = extra.as_object() { for (k, x) in o { v["inputs"][0][k] = x.clone(); } }
        serde_json::from_value(v).unwrap()
    }
    #[test]
    fn a_picked_nsz_is_turned_away_by_an_input_that_takes_only_nsp_and_xci() {
        let d = std::env::temp_dir().join(format!("rl-inputs-nsz-pick-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let nsz = d.join("Zelda [0100F2C0115B6000][v0].NSZ");
        std::fs::write(&nsz, b"PFS0").unwrap();
        let i: Input = serde_json::from_value(serde_json::json!({ "id": "game", "label": "Your game", "role": "game",
            "formats": [{ "type": "file", "extensions": ["nsp", "xci"] }] })).unwrap();
        let fits = i.fits(&nsz);
        let _ = std::fs::remove_dir_all(&d);
        assert!(!fits);
        assert!(!i.takes_file_named(&nsz));
        assert_eq!(i.not_its_kind(), "That isn't something this game reads. It takes one of these files:\n.nsp, .xci");
    }

    #[test]
    fn dlss_is_runtime_only_may_be_optional_and_has_no_formats() {
        assert!(validate(&dlss_profile(true, serde_json::json!({}))).is_ok());
        assert!(validate(&dlss_profile(false, serde_json::json!({}))).is_ok());
        assert!(validate(&dlss_profile(true, serde_json::json!({ "role": "key" }))).is_err());
        assert!(validate(&dlss_profile(true, serde_json::json!({ "formats": [{ "type": "file" }] }))).is_err());
        // Runtime is only for nvidia.dlss, and the shared Wii U key stays required.
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [{ "id": "x", "label": "X", "role": "runtime", "formats": [{ "type": "file" }] }] })).unwrap();
        assert!(validate(&p).is_err());
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [{ "id": "k", "label": "K", "role": "key", "shared": "wiiu.common-key", "optional": true }] })).unwrap();
        assert!(validate(&p).is_err());
        // Once per profile.
        let mut twice = dlss_profile(true, serde_json::json!({}));
        let mut second = twice.inputs[0].clone(); second.id = "dlss2".into(); second.destination = "b/nvngx_dlss.dll".into();
        twice.inputs.push(second);
        assert!(validate(&twice).is_err());
    }
    #[test]
    fn unknown_optional_inputs_are_skipped_and_their_arguments_left_out() {
        let p: Profile = serde_json::from_value(serde_json::json!({ "start": { "program": ["g.exe"], "args": ["--fw={input:fw}", "--x"] }, "inputs": [
            { "id": "fw", "label": "Future thing", "role": "firmware", "shared": "future.thing", "optional": true }
        ]})).unwrap();
        let mut p2 = p.clone();
        prepare(&mut p2, true);
        assert!(p2.inputs.is_empty());
        assert!(validate(&p2).is_ok());
        assert_eq!(arguments(&p2.start.as_ref().unwrap().args, &BTreeMap::new(), false), vec!["--x".to_string()]);
        // The raw file also passes the checker (an older launcher would have failed here).
        assert!(validate(&p).is_ok());
        // A required one still fails.
        let mut req = p.clone(); req.inputs[0].optional = false;
        prepare(&mut req, true);
        assert!(validate(&req).is_err());
    }
    #[test]
    fn dlss_is_skipped_where_it_doesnt_apply() {
        let mut p = dlss_profile(true, serde_json::json!({}));
        prepare(&mut p, false);
        assert!(p.inputs.is_empty());
        assert!(validate(&p).is_ok());
        assert_eq!(arguments(&p.start.as_ref().unwrap().args, &BTreeMap::new(), false), vec!["--fullscreen".to_string()]);
    }
    #[test]
    fn dlss_is_placed_never_over_a_shipped_file_and_goes_when_turned_off() {
        let (_, mut g, dir) = fixture();
        let p = dlss_profile(true, serde_json::json!({}));
        // Not fetched yet: no row path, setup isn't blocked, the argument is left out.
        assert!(rows(&p, &g, &dir).unwrap()[0].path.is_none());
        assert!(resolve(&p, &g, &dir).is_ok());
        let shared = dir.join("shared-runtime/nvidia.dlss/310.9.16");
        fs::create_dir_all(&shared).unwrap();
        fs::write(shared.join("nvngx_dlss.dll"), b"nvidia").unwrap();
        fs::write(dir.join("shared-runtime/nvidia.dlss/current.txt"), "310.9.16").unwrap();
        stage(&p, &mut g, &dir).unwrap();
        assert_eq!(fs::read(dir.join("nvngx_dlss.dll")).unwrap(), b"nvidia");
        assert!(excluded(&g, &dir.join("nvngx_dlss.dll")), "kept out of saves and backups");
        // Turned off: the managed copy goes.
        g.runtime_off.insert("dlss".into());
        assert!(rows(&p, &g, &dir).unwrap()[0].off);
        stage(&p, &mut g, &dir).unwrap();
        assert!(!dir.join("nvngx_dlss.dll").exists());
        // A file the game ships is left alone and used.
        g.runtime_off.clear();
        fs::write(dir.join("nvngx_dlss.dll"), b"the game's own").unwrap();
        assert!(rows(&p, &g, &dir).unwrap()[0].ships);
        stage(&p, &mut g, &dir).unwrap();
        assert_eq!(fs::read(dir.join("nvngx_dlss.dll")).unwrap(), b"the game's own");
        fs::remove_dir_all(dir).unwrap();
    }
    fn fixture() -> (Profile, Installed, PathBuf) {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("recomp-inputs-{}-{}", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        fs::create_dir_all(&dir).unwrap();
        let p: Profile = serde_json::from_value(serde_json::json!({"inputs":[
            {"id":"disc1","label":"Disc 1","role":"disc","formats":[{"type":"file","extensions":["nsp"],"requires":["keys"]},{"type":"folder"}]},
            {"id":"keys","label":"Switch keys","role":"key","shared":"switch.prod-keys"},
            {"id":"dlc","label":"DLC","role":"dlc","optional":true,"formats":[{"type":"file"}]}
        ]})).unwrap();
        (p, Installed { path: dir.clone(), ..Default::default() }, dir)
    }
    #[test]
    fn an_old_shared_switch_key_is_a_keys_file_picked_for_that_game() {
        let (p, _, dir) = fixture();
        let keys = &p.inputs[1];
        assert!(keys.shared.is_empty() && keys.picked());
        assert_eq!(keys.formats.len(), 1);
        assert_eq!(keys.formats[0].kind, "file");
        assert_eq!(keys.formats[0].extensions, vec!["keys".to_string()]);
        assert!(validate(&p).is_ok());
        // A file that declared both keys (about 18 projects did) still loads as it is.
        let both: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci", "nsp"], "requires": ["prod", "title"] }] },
            { "id": "prod", "label": "prod.keys", "role": "key", "shared": "switch.prod-keys", "destination": "prod.keys" },
            { "id": "title", "label": "title.keys", "role": "key", "shared": "switch.title-keys", "destination": "title.keys" }
        ]})).unwrap();
        assert!(validate(&both).is_ok());
        assert!(both.inputs.iter().all(|i| i.shared.is_empty()));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn keys_are_asked_for_only_while_a_format_that_requires_them_is_picked() {
        let (p, mut g, dir) = fixture();
        assert!(!rows(&p, &g, &dir).unwrap()[1].active);
        g.setup_inputs.insert("disc1".into(), dir.clone());
        assert!(!rows(&p, &g, &dir).unwrap()[1].active, "a folder needs no keys");
        assert!(resolve(&p, &g, &dir).is_ok());
        let nsp = dir.join("game.NSP"); fs::write(&nsp, b"fake package").unwrap();
        g.setup_inputs.insert("disc1".into(), nsp);
        let row = rows(&p, &g, &dir).unwrap().remove(1);
        assert!(row.active && row.file && !row.folder && row.shared.is_empty());
        assert_eq!(row.extensions, vec!["keys".to_string()]);
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("Switch keys"));
        fs::remove_dir_all(dir).unwrap();
    }
    /// A game that is an XCI, an NSP or a NUP, whose setup reads the console's firmware folder only
    /// for an NSP or a NUP (PokiNative's case), plus an optional file the project reads as it is.
    fn other_profile() -> Profile {
        serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["setup.exe"], "args": ["--game={input:game}", "--firmware={input:firmware}", "--font={input:font}"] },
            "inputs": [
                {"id":"game","label":"Your game","formats":[{"type":"file","extensions":["xci"]},{"type":"file","extensions":["nsp","nup"],"requires":["firmware"]}]},
                {"id":"firmware","label":"Your console's firmware folder","help":"The folder of .nca files you dumped from your Switch.","role":"other","formats":[{"type":"folder"}]},
                {"id":"font","label":"A font file","role":"other","optional":true,"formats":[{"type":"file","extensions":["ttf"]}]}
            ]
        })).unwrap()
    }
    fn other_row(p: &Profile, g: &Installed, dir: &Path, id: &str) -> Row {
        rows(p, g, dir).unwrap().into_iter().find(|r| r.id == id).unwrap()
    }
    #[test]
    fn an_input_with_role_other_takes_a_folder_and_is_passed_as_one_argument() {
        let (_, mut g, dir) = fixture();
        let p = other_profile();
        assert!(validate(&p).is_ok());
        let firmware = dir.join("My Firmware");
        fs::create_dir_all(&firmware).unwrap();
        let nsp = dir.join("game.nsp");
        fs::write(&nsp, b"package").unwrap();
        g.setup_inputs.insert("game".into(), nsp);
        g.setup_inputs.insert("firmware".into(), firmware.clone());
        let row = other_row(&p, &g, &dir, "firmware");
        assert_eq!(row.help, "The folder of .nca files you dumped from your Switch.");
        assert!(row.folder && !row.file);
        let args = arguments(&p.prepare.as_ref().unwrap().args, &available(&p, &g, &dir), false);
        assert!(args.contains(&format!("--firmware={}", firmware.display())), "{args:?}");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_input_with_role_other_takes_a_file_of_its_extensions_only() {
        let (_, mut g, dir) = fixture();
        let p = other_profile();
        let font = dir.join("menu.TTF");
        fs::write(&font, b"font").unwrap();
        g.setup_inputs.insert("font".into(), font.clone());
        assert_eq!(other_row(&p, &g, &dir, "font").path, Some(font.clone()));
        let args = arguments(&p.prepare.as_ref().unwrap().args, &available(&p, &g, &dir), false);
        assert!(args.contains(&format!("--font={}", font.display())), "{args:?}");
        // Another kind of file, or a folder, isn't it.
        let png = dir.join("menu.png");
        fs::write(&png, b"png").unwrap();
        g.setup_inputs.insert("font".into(), png);
        assert!(other_row(&p, &g, &dir, "font").path.is_none());
        g.setup_inputs.insert("font".into(), dir.clone());
        assert!(other_row(&p, &g, &dir, "font").path.is_none());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_empty_input_with_role_other_leaves_its_argument_out() {
        let (_, mut g, dir) = fixture();
        let p = other_profile();
        let xci = dir.join("game.xci");
        fs::write(&xci, b"cart").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        let args = arguments(&p.prepare.as_ref().unwrap().args, &available(&p, &g, &dir), false);
        assert_eq!(args.len(), 1, "only --game: {args:?}");
        assert!(resolve(&p, &g, &dir).is_ok(), "the optional font and the firmware an XCI doesn't need never hold setup back");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn requires_asks_for_an_input_with_role_other_only_for_its_format() {
        let (_, mut g, dir) = fixture();
        let p = other_profile();
        // Nothing picked, or an XCI: no firmware row.
        assert!(!other_row(&p, &g, &dir, "firmware").active);
        let xci = dir.join("game.xci");
        fs::write(&xci, b"cart").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        assert!(!other_row(&p, &g, &dir, "firmware").active);
        // A firmware folder picked before stays out of an XCI's setup.
        let firmware = dir.join("fw");
        fs::create_dir_all(&firmware).unwrap();
        g.setup_inputs.insert("firmware".into(), firmware);
        assert!(!available(&p, &g, &dir).contains_key("firmware"));
        // An NSP or a NUP: asked for, and passed.
        for name in ["game.nsp", "game.NUP"] {
            let file = dir.join(name);
            fs::write(&file, b"package").unwrap();
            g.setup_inputs.insert("game".into(), file);
            assert!(other_row(&p, &g, &dir, "firmware").active, "{name}");
            assert!(available(&p, &g, &dir).contains_key("firmware"), "{name}");
        }
        // The optional one no format names is always there.
        assert!(other_row(&p, &g, &dir, "font").active);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_required_input_with_role_other_holds_setup_until_it_is_there() {
        let (_, mut g, dir) = fixture();
        let p = other_profile();
        let nsp = dir.join("game.nsp");
        fs::write(&nsp, b"package").unwrap();
        g.setup_inputs.insert("game".into(), nsp);
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("firmware folder"));
        // Moved or deleted since it was picked: asked for again, as any other file is.
        let firmware = dir.join("fw");
        fs::create_dir_all(&firmware).unwrap();
        g.setup_inputs.insert("firmware".into(), firmware.clone());
        assert!(resolve(&p, &g, &dir).is_ok());
        fs::remove_dir_all(&firmware).unwrap();
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("firmware folder"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_input_with_role_other_is_never_checked_by_the_launcher() {
        let with = |extra: serde_json::Value| {
            let mut p = other_profile();
            let mut v = serde_json::to_value(&p.inputs[1]).unwrap();
            for (k, x) in extra.as_object().unwrap() { v[k] = x.clone(); }
            p.inputs[1] = serde_json::from_value(v).unwrap();
            validate(&p)
        };
        assert!(with(serde_json::json!({})).is_ok());
        assert!(with(serde_json::json!({ "check": { "file": "a.nca" } })).is_err());
        assert!(with(serde_json::json!({ "sha256": "a".repeat(64) })).is_err());
        assert!(with(serde_json::json!({ "contains": ["a.nca"] })).is_err());
        assert!(with(serde_json::json!({ "extract": "iso9660" })).is_err());
        // Its formats can name requires as any input's can, but not itself.
        assert!(with(serde_json::json!({ "formats": [{ "type": "folder", "requires": ["font"] }] })).is_ok());
        assert_eq!(with(serde_json::json!({ "formats": [{ "type": "folder", "requires": ["firmware"] }] })).unwrap_err(),
            "An input can't require itself, directly or through another input.");
        // No shared type for it: it's this project's own file.
        assert!(with(serde_json::json!({ "shared": "switch.firmware" })).is_err());
        // requires can name an input with role other, required or optional.
        let mut p = other_profile();
        p.inputs[0].formats[1].requires = vec!["firmware".into(), "font".into()];
        assert!(validate(&p).is_ok());
    }
    #[test]
    fn an_input_with_role_other_can_ask_for_another_row() {
        // The firmware folder an NSP needs asks for the optional font only once it's picked.
        let mut p = other_profile();
        p.inputs[1].formats[0].requires = vec!["font".into()];
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let nsp = dir.join("game.nsp");
        fs::write(&nsp, b"package").unwrap();
        g.setup_inputs.insert("game".into(), nsp);
        assert!(other_row(&p, &g, &dir, "firmware").active);
        assert!(!other_row(&p, &g, &dir, "font").active);
        let firmware = dir.join("fw");
        fs::create_dir_all(&firmware).unwrap();
        g.setup_inputs.insert("firmware".into(), firmware);
        assert!(other_row(&p, &g, &dir, "font").active);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_optional_input_with_role_other_can_ask_for_the_keys() {
        // A .nup needs no keys; the optional firmware (a folder or a .zip) does, as an XCI does.
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci"], "requires": ["keys"] }] },
            { "id": "firmware", "label": "Your Switch's firmware", "role": "other", "optional": true,
              "formats": [{ "type": "folder", "requires": ["keys"] }, { "type": "file", "extensions": ["zip"], "requires": ["keys"] }] },
            { "id": "keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
        ]})).unwrap();
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        assert!(!other_row(&p, &g, &dir, "keys").active, "a .nup alone needs no keys");
        assert!(other_row(&p, &g, &dir, "firmware").active);
        assert!(resolve(&p, &g, &dir).is_ok());
        let folder = dir.join("firmware"); fs::create_dir_all(&folder).unwrap();
        let zip = dir.join("firmware.zip"); fs::write(&zip, b"zip").unwrap();
        for pick in [folder, zip] {
            g.setup_inputs.insert("firmware".into(), pick);
            assert!(other_row(&p, &g, &dir, "keys").active);
            assert!(resolve(&p, &g, &dir).unwrap_err().contains("prod.keys"));
        }
        let keys = dir.join("prod.keys"); fs::write(&keys, b"keys").unwrap();
        g.setup_inputs.insert("keys".into(), keys);
        assert!(resolve(&p, &g, &dir).is_ok());
        // Taken away: the keys row goes again.
        g.setup_inputs.remove("firmware");
        assert!(!other_row(&p, &g, &dir, "keys").active);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_keys_file_is_remembered_for_its_game_only() {
        let (p, mut g, dir) = fixture();
        let nsp = dir.join("game.nsp"); fs::write(&nsp, b"fake package").unwrap();
        let key = dir.join("prod.keys"); fs::write(&key, format!("header_key = {}", "a".repeat(64))).unwrap();
        g.setup_inputs.insert("disc1".into(), nsp.clone());
        g.setup_inputs.insert("keys".into(), key.clone());
        assert_eq!(resolve(&p, &g, &dir).unwrap().get("keys"), Some(&key));
        // Another game that needs keys asks again: nothing is kept for every game.
        let other_dir = dir.join("other");
        fs::create_dir_all(&other_dir).unwrap();
        let mut other = Installed { path: other_dir.clone(), ..Default::default() };
        other.setup_inputs.insert("disc1".into(), nsp);
        assert!(resolve(&p, &other, &other_dir).unwrap_err().contains("Switch keys"));
        // Moved or deleted since it was picked: asked for again.
        fs::remove_file(&key).unwrap();
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("Switch keys"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn nothing_reads_or_writes_a_shared_store_for_switch_keys() {
        let (mut p, mut g, dir) = fixture();
        p.inputs[1].destination = "prod.keys".into();
        // An old shared copy on this PC is never used.
        let old = dir.join("shared-keys/switch.prod-keys/prod.keys");
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, format!("header_key = {}", "a".repeat(64))).unwrap();
        let nsp = dir.join("game.nsp"); fs::write(&nsp, b"data").unwrap();
        g.setup_inputs.insert("disc1".into(), nsp);
        assert!(rows(&p, &g, &dir).unwrap()[1].path.is_none());
        assert!(resolve(&p, &g, &dir).is_err());
        assert!(key_name("switch.prod-keys").is_none() && key_name("switch.title-keys").is_none());
        assert!(import_key(&dir, "switch.prod-keys", &old).is_err());
        // Picked and placed: the game's folder gets it, the old store is left as it was.
        let key = dir.join("mine.keys"); fs::write(&key, b"mine").unwrap();
        g.setup_inputs.insert("keys".into(), key);
        stage(&p, &mut g, &dir).unwrap();
        assert_eq!(fs::read(dir.join("prod.keys")).unwrap(), b"mine");
        assert_eq!(fs::read_dir(dir.join("shared-keys")).unwrap().count(), 1);
        assert!(old.is_file());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_new_file_writes_keys_as_a_plain_file_input() {
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci", "nsp"], "requires": ["prod", "title"] }] },
            { "id": "prod", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }], "destination": "prod.keys" },
            { "id": "title", "label": "title.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }], "destination": "title.keys" }
        ]})).unwrap();
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        assert!(resolve(&p, &g, &dir).is_ok(), "a .nup needs no keys");
        let xci = dir.join("game.xci"); fs::write(&xci, b"xci").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("prod.keys"));
        let mut copy = p.clone(); copy.inputs[0].formats[1].requires.clear(); copy.inputs[1].formats[0].requires.push("game".into());
        assert_eq!(validate(&copy).unwrap_err(), "Format dependencies can't name the game's copy: it's always asked for.");
        // A key needs formats like any file, and requires names only an input of this profile.
        let mut bare = p.clone(); bare.inputs[1].formats.clear();
        assert!(validate(&bare).is_err());
        let mut unknown = p.clone(); unknown.inputs[0].formats[1].requires.push("firmware".into());
        assert!(validate(&unknown).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    /// A .nup game whose optional firmware (a folder or a .zip) needs prod.keys, as an XCI does.
    fn firmware_profile() -> Profile {
        serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci"], "requires": ["keys"] }] },
            { "id": "firmware", "label": "Your Switch's firmware", "role": "dlc", "optional": true,
              "formats": [{ "type": "folder", "requires": ["keys"] }, { "type": "file", "extensions": ["zip"], "requires": ["keys"] }] },
            { "id": "keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
        ]})).unwrap()
    }
    fn active(p: &Profile, g: &Installed, dir: &Path, id: &str) -> bool {
        rows(p, g, dir).unwrap().into_iter().find(|r| r.id == id).unwrap().active
    }
    #[test]
    fn a_firmware_pick_asks_for_the_keys_and_taking_it_away_hides_them() {
        let p = firmware_profile();
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        assert!(!active(&p, &g, &dir, "keys"), "a .nup alone needs no keys");
        assert!(resolve(&p, &g, &dir).is_ok());
        // A firmware folder, or its .zip: the keys are asked for, and hold Set Up until picked.
        let folder = dir.join("firmware"); fs::create_dir_all(&folder).unwrap();
        let zip = dir.join("firmware.zip"); fs::write(&zip, b"zip").unwrap();
        for pick in [folder, zip] {
            g.setup_inputs.insert("firmware".into(), pick);
            assert!(active(&p, &g, &dir, "keys"));
            assert!(resolve(&p, &g, &dir).unwrap_err().contains("prod.keys"));
        }
        // Taken away: the keys row goes again.
        g.setup_inputs.remove("firmware");
        assert!(!active(&p, &g, &dir, "keys"));
        assert!(resolve(&p, &g, &dir).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_file_left_picked_in_a_row_nothing_asks_for_asks_for_nothing() {
        // prod.keys asks for title.keys. With a .nup, prod.keys isn't asked for, so the prod.keys
        // file picked for an XCI before doesn't bring title.keys back.
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci"], "requires": ["prod"] }] },
            { "id": "prod", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"], "requires": ["title"] }] },
            { "id": "title", "label": "title.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
        ]})).unwrap();
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let xci = dir.join("game.xci"); fs::write(&xci, b"xci").unwrap();
        let prod = dir.join("prod.keys"); fs::write(&prod, b"keys").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        g.setup_inputs.insert("prod".into(), prod);
        assert!(active(&p, &g, &dir, "prod") && active(&p, &g, &dir, "title"));
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        assert!(!active(&p, &g, &dir, "prod") && !active(&p, &g, &dir, "title"));
        assert!(resolve(&p, &g, &dir).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn leaving_out_any_inputs_of_a_valid_profile_keeps_it_valid() {
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "role": "game", "formats": [{ "type": "file", "extensions": ["xci"], "requires": ["prod"] }, { "type": "file", "extensions": ["nsp"], "requires": ["prod", "title"] }] },
            { "id": "prod", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"], "requires": ["title"] }] },
            { "id": "title", "label": "title.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] },
            { "id": "firmware", "label": "Firmware", "role": "other", "optional": true, "formats": [{ "type": "folder", "requires": ["prod"] }] }
        ], "start": { "program": ["game"], "args": ["{input:game}", "{input:prod}", "{input:title}", "{input:firmware}"] } })).unwrap();
        assert_eq!(validate(&p), Ok(()));
        let ids: Vec<String> = p.inputs.iter().map(|i| i.id.clone()).collect();
        for mask in 0..(1u32 << ids.len()) {
            let out: Vec<String> = ids.iter().enumerate().filter(|(n, _)| mask & (1 << n) != 0).map(|(_, id)| id.clone()).collect();
            let mut q = p.clone();
            leave_out(&mut q, &out);
            assert!(q.inputs.iter().flat_map(|i| &i.formats).flat_map(|f| &f.requires).all(|id| !out.contains(id)), "{out:?}");
            assert_eq!(q.skipped_inputs, out);
            // Taking out the copy makes the next input the copy, which the rule for the copy judges
            // on its own; every other set stays valid.
            if !out.contains(&"game".to_string()) {
                assert_eq!(validate(&q), Ok(()), "{out:?}");
            }
        }
    }

    #[test]
    fn an_input_that_requires_itself_directly_or_through_another_is_refused() {
        let with = |prod: &[&str], title: &[&str]| -> Profile {
            serde_json::from_value(serde_json::json!({ "inputs": [
                { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["xci"], "requires": ["prod"] }] },
                { "id": "prod", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"], "requires": prod }] },
                { "id": "title", "label": "title.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"], "requires": title }] }
            ]})).unwrap()
        };
        assert!(validate(&with(&["title"], &[])).is_ok());
        let round = "An input can't require itself, directly or through another input.";
        assert_eq!(validate(&with(&["prod"], &[])).unwrap_err(), round);
        assert_eq!(validate(&with(&["title"], &["prod"])).unwrap_err(), round);
    }
    /// A game that is a .nup or an XCI, whose XCI also needs the title update and may take the DLC.
    fn update_only_for_xci() -> Profile {
        serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci"], "requires": ["update", "dlc"] }] },
            { "id": "update", "label": "The update (.nsp)", "role": "update", "formats": [{ "type": "file", "extensions": ["nsp"] }] },
            { "id": "dlc", "label": "The DLC (.nsp)", "role": "dlc", "optional": true, "formats": [{ "type": "file", "extensions": ["nsp"] }] }
        ]})).unwrap()
    }
    #[test]
    fn an_xci_can_require_the_update_and_a_nup_does_not() {
        let p = update_only_for_xci();
        assert!(validate(&p).is_ok());
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        assert!(!active(&p, &g, &dir, "update"));
        assert!(resolve(&p, &g, &dir).is_ok());
        let xci = dir.join("game.xci"); fs::write(&xci, b"xci").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        assert!(active(&p, &g, &dir, "update"));
        assert!(resolve(&p, &g, &dir).unwrap_err().contains("The update"));
        let update = dir.join("update.nsp"); fs::write(&update, b"nsp").unwrap();
        g.setup_inputs.insert("update".into(), update);
        assert!(resolve(&p, &g, &dir).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn an_optional_input_a_format_requires_is_shown_only_then_and_never_holds_setup() {
        let p = update_only_for_xci();
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup"); fs::write(&nup, b"nup").unwrap();
        g.setup_inputs.insert("game".into(), nup);
        let dlc = dir.join("dlc.nsp"); fs::write(&dlc, b"dlc").unwrap();
        g.setup_inputs.insert("dlc".into(), dlc.clone());
        // Not shown with a .nup: a DLC picked before isn't passed.
        assert!(!active(&p, &g, &dir, "dlc"));
        assert!(!available(&p, &g, &dir).contains_key("dlc"));
        let xci = dir.join("game.xci"); fs::write(&xci, b"xci").unwrap();
        let update = dir.join("update.nsp"); fs::write(&update, b"nsp").unwrap();
        g.setup_inputs.insert("game".into(), xci);
        g.setup_inputs.insert("update".into(), update);
        assert!(active(&p, &g, &dir, "dlc"));
        assert_eq!(available(&p, &g, &dir).get("dlc"), Some(&dlc));
        g.setup_inputs.remove("dlc");
        assert!(resolve(&p, &g, &dir).is_ok(), "an optional row shown by requires stays optional");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_skipped_input_is_taken_out_of_requires_and_the_file_still_loads() {
        let mut p: Profile = serde_json::from_value(serde_json::json!({ "start": { "program": ["g.exe"], "args": ["--fw={input:fw}"] }, "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["xci"], "requires": ["fw", "keys"] }] },
            { "id": "fw", "label": "A newer kind of file", "role": "future", "optional": true, "formats": [{ "type": "folder" }] },
            { "id": "keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
        ]})).unwrap();
        prepare(&mut p, true);
        assert_eq!(p.inputs[0].formats[0].requires, vec!["keys".to_string()]);
        assert!(validate(&p).is_ok());
    }
    #[test]
    fn scope_and_paths_are_closed() {
        let (mut p, _, dir) = fixture();
        p.inputs[1].shared = "ps2.bios".into(); assert!(validate(&p).is_err());
        // A Switch key named as shared after the file is read (never from a file) isn't a shared type.
        p.inputs[1].shared = "switch.prod-keys".into(); p.inputs[1].formats.clear(); assert!(validate(&p).is_err());
        for path in ["../keys", "C:/keys", "/keys", "a/../keys", "a\\keys", "a/./keys"] { assert!(!relative(path), "{path}"); }
        assert!(check_key("switch.prod-keys", b"not keys").is_err());
        assert!(check_key("wiiu.common-key", &[0;16]).is_ok());
        assert!(check_key("wiiu.common-key", &[0;15]).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn four_discs_three_dlc_and_optional_arguments() {
        let p: Profile = serde_json::from_str(include_str!("../../docs/examples/multidisc-inputs.json")).unwrap();
        validate(&p).unwrap();
        let (_, mut g, dir) = fixture();
        assert_eq!(rows(&p, &g, &dir).unwrap().len(), 7);
        assert!(resolve(&p, &g, &dir).is_err());
        for n in 1..=4 { let path = dir.join(format!("Disc {n}.iso")); fs::write(&path, b"not hashed").unwrap(); g.setup_inputs.insert(format!("disc{n}"), path); }
        let paths = resolve(&p, &g, &dir).unwrap();
        assert_eq!(paths.len(), 4);
        let args = arguments(&p.prepare.as_ref().unwrap().args, &paths, false);
        assert_eq!(args.len(), 4);
        assert!(args[0].contains("Disc 1.iso"));
        assert!(!args.iter().any(|a| a.contains("dlc")));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn staged_keys_are_private_copies_and_not_saves() {
        let (mut p, mut g, dir) = fixture();
        p.inputs[1].destination = "keys/private.bin".into();
        let nsp = dir.join("game.nsp"); fs::write(&nsp, b"data").unwrap(); g.setup_inputs.insert("disc1".into(), nsp);
        let key = dir.join("source.keys"); fs::write(&key, format!("header_key = {}", "a".repeat(64))).unwrap();
        g.setup_inputs.insert("keys".into(), key.clone());
        stage(&p, &mut g, &dir).unwrap();
        let delivered = dir.join("keys/private.bin");
        assert!(excluded(&g, &delivered));
        // A prod.keys or title.keys in the game's folder is never save data, whoever put it there.
        assert!(excluded(&g, &dir.join("Prod.Keys")) && excluded(&g, &dir.join("sub/title.keys")));
        fs::write(&delivered, b"changed by game").unwrap();
        assert_ne!(fs::read(&delivered).unwrap(), fs::read(&key).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn the_wii_u_common_key_is_still_kept_once_and_removed_everywhere() {
        let (_, mut g, dir) = fixture();
        let p: Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "folder" }] },
            { "id": "common", "label": "Wii U common key", "role": "key", "shared": "wiiu.common-key", "destination": "keys/common.key" }
        ]})).unwrap();
        g.setup_inputs.insert("game".into(), dir.clone());
        assert!(resolve(&p, &g, &dir).is_err());
        let key = dir.join("source.key"); fs::write(&key, "0".repeat(32)).unwrap();
        import_key(&dir, "wiiu.common-key", &key).unwrap();
        stage(&p, &mut g, &dir).unwrap();
        let delivered = dir.join("keys/common.key");
        assert!(delivered.is_file() && excluded(&g, &delivered));
        remove_key(&p, &g, &dir, "common").unwrap();
        assert!(!delivered.exists()); assert!(key.exists());
        assert!(resolve(&p, &g, &dir).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn refuse_unmanaged_destination_and_cleanup_removed_dlc() {
        let (mut p, mut g, dir) = fixture();
        p.inputs[2].destination = "dlc.bin".into();
        g.setup_inputs.insert("disc1".into(), dir.clone());
        let source = dir.join("original-dlc.bin"); fs::write(&source, b"DLC").unwrap();
        g.setup_inputs.insert("dlc".into(), source.clone());
        let target = dir.join("dlc.bin"); fs::write(&target, b"user file").unwrap();
        assert!(stage(&p, &mut g, &dir).is_err()); assert_eq!(fs::read(&target).unwrap(), b"user file");
        fs::remove_file(&target).unwrap(); stage(&p, &mut g, &dir).unwrap();
        g.setup_inputs.remove("dlc"); stage(&p, &mut g, &dir).unwrap();
        assert!(!target.exists()); assert!(source.exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_game_writing_a_placed_file_leaves_the_players_original() {
        let (mut p, mut g, dir) = fixture();
        p.inputs[2].destination = "dlc.bin".into();
        g.setup_inputs.insert("disc1".into(), dir.clone());
        let source = dir.join("original-dlc.bin"); fs::write(&source, b"DLC").unwrap();
        g.setup_inputs.insert("dlc".into(), source.clone());
        stage(&p, &mut g, &dir).unwrap();
        fs::write(dir.join("dlc.bin"), b"written by the game").unwrap();
        assert_eq!(fs::read(&source).unwrap(), b"DLC");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn stage_cancellable_cleans_up_temp_file_when_stopped() {
        let (mut p, mut g, dir) = fixture();
        p.inputs[2].destination = "dlc.bin".into();
        g.setup_inputs.insert("disc1".into(), dir.clone());
        let source = dir.join("original-dlc.bin");
        fs::write(&source, vec![42u8; 2 * 1024 * 1024]).unwrap();
        g.setup_inputs.insert("dlc".into(), source.clone());
        let res = stage_cancellable(&p, &mut g, &dir, &|| true);
        assert!(res.is_err());
        assert!(!dir.join("dlc.bin").exists());
        let has_temp = fs::read_dir(&dir).unwrap().flatten().any(|e| {
            e.file_name().to_string_lossy().starts_with(".recomplauncher-input-")
        });
        assert!(!has_temp, "Temporary .recomplauncher-input file was not cleaned up!");
        fs::remove_dir_all(dir).unwrap();
    }

    const BASE: u64 = 0x0100_f430_08c4_4000;

    /// A Switch game that takes a .nup (or an .nsp with keys), with an update and DLC as their own
    /// rows, the way projects that read a .nup's titles declare them. `update` is the update row.
    fn nup_profile(update: serde_json::Value) -> Profile {
        serde_json::from_value(serde_json::json!({ "start": { "program": ["g.exe"] },
            "prepare": { "program": ["setup.exe"], "args": ["--game={input:game}", "--update={input:update}", "--dlc={input:dlc}"] }, "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["nsp"], "requires": ["keys"] }] },
            update,
            { "id": "dlc", "label": "DLC", "role": "dlc", "optional": true, "formats": [{ "type": "file", "extensions": ["nsp"] }] },
            { "id": "keys", "label": "Switch keys", "role": "key", "shared": "switch.prod-keys" }
        ]})).unwrap()
    }
    fn update_row(optional: bool) -> serde_json::Value {
        serde_json::json!({ "id": "update", "label": "The update", "role": "update", "optional": optional, "formats": [{ "type": "file", "extensions": ["nsp"] }] })
    }
    /// The game picked as a .nup holding these titles (id, version).
    fn with_nup(titles: &[(u64, u32)]) -> (Installed, PathBuf) {
        let (_, mut g, dir) = fixture();
        let nup = dir.join("game.nup");
        fs::write(&nup, crate::nup::tests::titles(titles)).unwrap();
        g.setup_inputs.insert("game".into(), nup);
        (g, dir)
    }
    fn row<'a>(rows: &'a [Row], id: &str) -> &'a Row {
        rows.iter().find(|r| r.id == id).unwrap()
    }

    #[test]
    fn a_nup_with_its_update_and_dlc_fills_those_rows() {
        let p = nup_profile(update_row(true));
        let (g, dir) = with_nup(&[(BASE, 0), (BASE, 393216), (BASE + 0x1002, 0)]);
        let rows = rows(&p, &g, &dir).unwrap();
        let (update, dlc) = (row(&rows, "update"), row(&rows, "dlc"));
        assert!(update.included && update.path.is_none());
        assert!(dlc.included);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_base_only_nup_fills_nothing() {
        let p = nup_profile(update_row(true));
        let (g, dir) = with_nup(&[(BASE, 0)]);
        let rows = rows(&p, &g, &dir).unwrap();
        assert!(!row(&rows, "update").included && !row(&rows, "dlc").included);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_required_update_in_the_nup_does_not_block_and_its_argument_is_left_out() {
        let p = nup_profile(update_row(false));
        let (g, dir) = with_nup(&[(BASE, 0), (BASE, 65536)]);
        let paths = resolve(&p, &g, &dir).unwrap();
        assert!(!paths.contains_key("update"));
        let args = arguments(&p.prepare.as_ref().unwrap().args, &available(&p, &g, &dir), false);
        assert_eq!(args.len(), 1, "only --game is passed: {args:?}");
        assert!(args[0].starts_with("--game="));
        // Not in the .nup: still asked for.
        let (g, dir2) = with_nup(&[(BASE, 0)]);
        assert!(resolve(&p, &g, &dir2).is_err());
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(dir2).unwrap();
    }

    #[test]
    fn a_file_picked_for_the_row_wins_over_the_nup() {
        let p = nup_profile(update_row(true));
        let (mut g, dir) = with_nup(&[(BASE, 0), (BASE, 65536)]);
        let file = dir.join("update.nsp");
        fs::write(&file, b"update").unwrap();
        g.setup_inputs.insert("update".into(), file.clone());
        let rows = rows(&p, &g, &dir).unwrap();
        assert_eq!(row(&rows, "update").path.as_ref(), Some(&file));
        assert!(!row(&rows, "update").included);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_nsp_copy_or_a_game_that_takes_no_nup_fills_nothing() {
        // The same titles in a file picked as an .nsp copy: only a game input that takes .nup counts.
        let mut p = nup_profile(update_row(false));
        let (mut g, dir) = with_nup(&[(BASE, 0), (BASE, 65536)]);
        let nsp = dir.join("game.nsp");
        fs::write(&nsp, b"PFS0").unwrap();
        g.setup_inputs.insert("game".into(), nsp);
        assert!(!row(&rows(&p, &g, &dir).unwrap(), "update").included);
        let (g, dir2) = with_nup(&[(BASE, 0), (BASE, 65536)]);
        p.inputs[0].formats.retain(|f| !f.extensions.contains(&"nup".to_string()));
        p.inputs[0].formats.push(Format { kind: "file".into(), extensions: vec!["xci".into()], ..Default::default() });
        assert!(!row(&rows(&p, &g, &dir2).unwrap(), "update").included);
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(dir2).unwrap();
    }

    #[test]
    fn an_update_for_one_known_file_or_placed_in_the_game_is_never_claimed() {
        let (g, dir) = with_nup(&[(BASE, 0), (BASE, 65536)]);
        for rule in [serde_json::json!({ "sha256": "ab".repeat(32) }), serde_json::json!({ "name": "update.nsp" }), serde_json::json!({ "into": "updates" })] {
            let mut update = update_row(false);
            for (k, v) in rule.as_object().unwrap() { update[k] = v.clone(); }
            let p = nup_profile(update);
            assert!(!row(&rows(&p, &g, &dir).unwrap(), "update").included, "{rule}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn several_dlc_rows_are_filled_only_when_the_nup_has_as_many_dlc() {
        let mut p = nup_profile(update_row(true));
        let mut dlc2 = p.inputs[2].clone();
        dlc2.id = "dlc2".into();
        p.inputs.insert(3, dlc2);
        let (g, dir) = with_nup(&[(BASE, 0), (BASE + 0x1001, 0)]);
        let rows1 = rows(&p, &g, &dir).unwrap();
        assert!(!row(&rows1, "dlc").included && !row(&rows1, "dlc2").included, "one DLC for two rows: can't tell which");
        let (g, dir2) = with_nup(&[(BASE, 0), (BASE + 0x1001, 0), (BASE + 0x1002, 0)]);
        let rows2 = rows(&p, &g, &dir2).unwrap();
        assert!(row(&rows2, "dlc").included && row(&rows2, "dlc2").included);
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(dir2).unwrap();
    }
}
