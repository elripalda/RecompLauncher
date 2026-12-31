//! The types of file a player's copy of a game comes in: one row for each, with all the launcher
//! keeps about it. The folder scan, the file browser, save copies, the check of a picked program,
//! the converter and the window's file picker all ask this table.

use crate::convert;
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    /// A cartridge's ROM, or a console's game file (a Switch dump, an Amiga disk). Never a program.
    Cartridge,
    Disc,
    /// A small text file that lists a disc's files, or each disc of a set.
    Sheet,
    /// A Wii U disc image, or Cemu's archive of one.
    WiiU,
    Archive,
    /// Told by its place rather than its type: programs and other files end in it too.
    Other,
}

pub struct FileType {
    /// Lower case, without the dot.
    pub ext: &'static str,
    pub kind: Kind,
    /// The folder scan finds these.
    pub scanned: bool,
    /// The console the type alone says it's for, or "".
    pub system: &'static str,
    /// What reads it to make a plain copy.
    pub converter: Option<convert::Kind>,
    /// The consoles whose file picker shows it.
    pub shown_for: &'static [&'static str],
}

const fn row(ext: &'static str, kind: Kind, scanned: bool, system: &'static str, shown_for: &'static [&'static str]) -> FileType {
    FileType { ext, kind, scanned, system, converter: None, shown_for }
}

/// One the scan finds.
const fn scan(ext: &'static str, kind: Kind, system: &'static str, shown_for: &'static [&'static str]) -> FileType {
    row(ext, kind, true, system, shown_for)
}

/// One the scan leaves out: too many other files end in it, or it can't be told what's in it.
const fn pick(ext: &'static str, kind: Kind, shown_for: &'static [&'static str]) -> FileType {
    row(ext, kind, false, "", shown_for)
}

/// The same type, with what makes a plain copy of it.
const fn packed(t: FileType, converter: convert::Kind) -> FileType {
    FileType { converter: Some(converter), ..t }
}

use convert::Kind::{Chd, Cso, Nintendo};
use Kind::{Archive, Cartridge, Disc, Other, Sheet, WiiU};

const SWITCH: &[&str] = &["switch", "switch2"];
const GAME_BOY: &[&str] = &["gb", "gbc"];
/// The consoles whose ROMs come in archives. A Switch dump is never packed in one.
const PACKED_ROMS: &[&str] = &["n64", "atari2600", "nes", "snes", "gb", "gbc", "gba", "ds", "3ds", "vb", "genesis", "s32x", "gg", "sms", "amiga"];
/// An arcade set is a .zip or .7z the emulator reads as it is, never a .rar.
const PACKED_ROMS_AND_SETS: &[&str] = &["n64", "atari2600", "nes", "snes", "gb", "gbc", "gba", "ds", "3ds", "vb", "genesis", "s32x", "gg", "sms", "amiga", "arcade"];

/// The file picker names a console's types in this order.
pub const FILE_TYPES: &[FileType] = &[
    scan("z64", Cartridge, "n64", &["n64"]),
    scan("n64", Cartridge, "n64", &["n64"]),
    scan("v64", Cartridge, "n64", &["n64"]),
    scan("a26", Cartridge, "atari2600", &["atari2600"]),
    scan("nes", Cartridge, "nes", &["nes"]),
    scan("fds", Cartridge, "nes", &["nes"]),
    scan("unf", Cartridge, "nes", &["nes"]),
    pick("unif", Cartridge, &["nes"]),
    scan("sfc", Cartridge, "snes", &["snes"]),
    scan("smc", Cartridge, "snes", &["snes"]),
    scan("gbc", Cartridge, "gbc", GAME_BOY),
    scan("gb", Cartridge, "gb", GAME_BOY),
    scan("gba", Cartridge, "gba", &["gba"]),
    scan("nds", Cartridge, "ds", &["ds"]),
    scan("3ds", Cartridge, "3ds", &["3ds"]),
    scan("cci", Cartridge, "3ds", &["3ds"]),
    scan("cia", Cartridge, "3ds", &["3ds"]),
    scan("cxi", Cartridge, "3ds", &["3ds"]),
    // A Mac's programs end in it too.
    pick("app", Other, &["3ds"]),
    scan("vb", Cartridge, "vb", &["vb"]),
    scan("vboy", Cartridge, "vb", &["vb"]),
    // Switch dumps: an NSP or XCI, and the NSZ or XCZ the nsz tool compresses one into. What's inside
    // any of them needs keys; only their outer layout and their names are ever read.
    scan("xci", Cartridge, "switch", SWITCH),
    scan("nsp", Cartridge, "switch", SWITCH),
    scan("xcz", Cartridge, "switch", SWITCH),
    scan("nsz", Cartridge, "switch", SWITCH),
    // A dump of either console; roms::fits lets it serve both.
    scan("nup", Cartridge, "switch2", SWITCH),
    pick("nca", Other, SWITCH),
    // Markdown too: the scan and the file browser look for a Mega Drive header in it.
    scan("md", Cartridge, "genesis", &["genesis"]),
    scan("gen", Cartridge, "genesis", &["genesis"]),
    scan("smd", Cartridge, "genesis", &["genesis"]),
    scan("32x", Cartridge, "s32x", &["s32x"]),
    scan("gg", Cartridge, "gg", &["gg"]),
    scan("sms", Cartridge, "sms", &["sms"]),
    scan("adf", Cartridge, "amiga", &["amiga"]),
    scan("hdf", Cartridge, "amiga", &["amiga"]),
    scan("ipf", Cartridge, "amiga", &["amiga"]),
    scan("lha", Cartridge, "amiga", &["amiga"]),
    pick("dms", Cartridge, &["amiga"]),
    // A disc's track, a cartridge's ROM, a save or a Linux program.
    pick("bin", Disc, &["atari2600", "genesis", "s32x", "cdi"]),
    pick("zip", Archive, PACKED_ROMS_AND_SETS),
    pick("7z", Archive, PACKED_ROMS_AND_SETS),
    pick("rar", Archive, PACKED_ROMS),
    packed(scan("chd", Disc, "", &["arcade", "cdi"]), Chd),
    scan("cue", Sheet, "", &["cdi"]),
    scan("gdi", Sheet, "", &[]),
    scan("m3u", Sheet, "", &[]),
    scan("iso", Disc, "", &["cdi"]),
    pick("xiso", Disc, &[]),
    pick("img", Disc, &[]),
    pick("cdi", Disc, &[]),
    pick("pbp", Disc, &[]),
    packed(pick("cso", Disc, &[]), Cso),
    packed(pick("zso", Disc, &[]), Cso),
    // Either console's game can be in most of these: the scan reads the disc's header (GC_OR_WII).
    scan("gcm", Disc, "gc", &[]),
    packed(scan("rvz", Disc, "gc", &[]), Nintendo),
    packed(scan("wia", Disc, "", &[]), Nintendo),
    packed(scan("wbfs", Disc, "wii", &[]), Nintendo),
    // A PSP disc can have this name too: convert::kind_of looks inside.
    packed(scan("ciso", Disc, "", &[]), Nintendo),
    packed(pick("gcz", Disc, &[]), Nintendo),
    packed(pick("tgc", Disc, &[]), Nintendo),
    pick("nkit", Disc, &[]),
    pick("nfs", Disc, &[]),
    scan("wua", WiiU, "", &[]),
    scan("wux", WiiU, "", &[]),
    scan("wud", WiiU, "", &[]),
];

/// One file type by its name (lower case, no dot).
pub fn file_type(ext: &str) -> Option<&'static FileType> {
    FILE_TYPES.iter().find(|t| t.ext == ext)
}

pub fn is_cartridge(ext: &str) -> bool {
    file_type(ext).is_some_and(|t| t.kind == Cartridge)
}

/// A disc image, or a sheet that stands for one.
pub fn is_disc(ext: &str) -> bool {
    file_type(ext).is_some_and(|t| matches!(t.kind, Disc | Sheet | WiiU))
}

/// Whether the scan finds files of this type as `kind`.
pub fn scanned_as(ext: &str, kind: Kind) -> bool {
    file_type(ext).is_some_and(|t| t.scanned && t.kind == kind)
}

pub fn converter(ext: &str) -> Option<convert::Kind> {
    file_type(ext).and_then(|t| t.converter)
}

fn named(want: impl Fn(&FileType) -> bool) -> Vec<&'static str> {
    FILE_TYPES.iter().filter(|t| want(t)).map(|t| t.ext).collect()
}

/// What the window's file picker needs of the table (`S.fileTypes` in ui/app.js).
pub fn for_window() -> Value {
    let mut consoles = serde_json::Map::new();
    for c in crate::consoles::CONSOLES {
        let shown = named(|t| t.shown_for.contains(&c.id));
        if !shown.is_empty() {
            consoles.insert(c.id.into(), json!(shown));
        }
    }
    json!({
        "consoles": consoles,
        "disc": named(|t| is_disc(t.ext)),
        "archives": named(|t| t.kind == Archive),
        "madePlain": named(|t| t.converter.is_some()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sorted(mut list: Vec<&'static str>) -> Vec<&'static str> {
        list.sort_unstable();
        list
    }

    #[test]
    fn each_type_has_one_row() {
        let all = sorted(named(|_| true));
        let mut once = all.clone();
        once.dedup();
        assert_eq!(all, once);
    }

    #[test]
    fn each_console_named_is_one_the_launcher_knows() {
        let ids = FILE_TYPES.iter().flat_map(|t| t.shown_for.iter().copied().chain([t.system]));
        let unknown: Vec<&str> = ids.filter(|id| !id.is_empty() && crate::consoles::console(id).is_none()).collect();
        assert!(unknown.is_empty(), "{unknown:?}");
    }

    /// Save copies leave these out too (saves::is_save_file), so a type that is a game's save
    /// somewhere must not get in: .bin, .img, .app, .nca, .pbp...
    #[test]
    fn the_scan_and_save_copies_know_these_types_and_no_others() {
        let want = vec![
            "32x", "3ds", "a26", "adf", "cci", "chd", "cia", "ciso", "cue", "cxi", "fds", "gb", "gba", "gbc", "gcm", "gdi", "gen", "gg", "hdf", "ipf", "iso", "lha", "m3u", "md", "n64", "nds", "nes",
            "nsp", "nsz", "nup", "rvz", "sfc", "smc", "smd", "sms", "unf", "v64", "vb", "vboy", "wbfs", "wia", "wua", "wud", "wux", "xci", "xcz", "z64",
        ];
        assert_eq!(sorted(named(|t| t.scanned)), want);
    }

    #[test]
    fn a_plain_copy_is_made_of_these_types_and_no_others() {
        assert_eq!(sorted(named(|t| t.converter.is_some())), vec!["chd", "ciso", "cso", "gcz", "rvz", "tgc", "wbfs", "wia", "zso"]);
    }

    #[test]
    fn the_window_gets_each_consoles_types() {
        let sent = for_window();
        assert_eq!(sent["consoles"]["snes"], json!(["sfc", "smc", "zip", "7z", "rar"]));
        assert_eq!(sent["consoles"]["switch"], json!(["xci", "nsp", "xcz", "nsz", "nup", "nca"]));
        assert_eq!(sent["consoles"]["arcade"], json!(["zip", "7z", "chd"]));
        assert_eq!(sent["consoles"].get("ps2"), None);
    }
}
