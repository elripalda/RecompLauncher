//! Games the player adds to a program that plays files of their own. The program's
//! recomplauncher.json says what it takes (`"player_games"`), and the list is kept on its install
//! (`Installed::player_games`). From there on each one is a game of a pack (games.rs): its own tile,
//! play time and saves. The files stay where the player keeps them; only where they are is kept.

use crate::games::{id_ok, Game};
use crate::library::same_path;
use crate::roms::{self, RomFile};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Stands for a game's id, so each game can have a save place of its own.
pub const GAME_ID: &str = "{game_id}";
/// Stands for the player's file in the arguments.
const GAME: &str = "{game}";
/// More than the smallest disc image roms::identify takes for a game (50 MB).
const PAST_SCAN_MINIMUM: u64 = 64 * 1024 * 1024;

/// What a program takes: its `player_games`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Takes {
    /// File types, without the dot, and whole names ("eboot.bin") of a program file that stands for
    /// the folder its game is in.
    pub types: Vec<String>,
    /// Added after `start.args` when one of these games is played.
    pub args: Vec<String>,
    /// Where each game keeps its saves, as the top-level `saves`. None: shared.
    #[serde(default)]
    pub saves: Vec<String>,
}

impl Takes {
    /// Whether it opens a file, by its type or its whole name.
    pub fn opens(&self, file: &Path) -> bool {
        let Some(ext) = file.extension().and_then(|e| e.to_str()) else { return false };
        self.names(file) || self.types.iter().any(|t| t.eq_ignore_ascii_case(ext))
    }

    /// Whether its whole name is on the list. Such a file is called the same in every game.
    fn names(&self, file: &Path) -> bool {
        let name = file.file_name().unwrap_or_default();
        self.types.iter().any(|t| t.contains('.') && name.eq_ignore_ascii_case(t))
    }

    /// The file in an extracted game's folder that starts it: the other way round from `place`.
    fn program_in(&self, folder: &Path) -> Option<PathBuf> {
        let inside = |name: &String| ["", "USRDIR/", "PS3_GAME/USRDIR/"].map(|at| format!("{at}{name}"));
        let names = self.types.iter().filter(|t| t.contains('.')).flat_map(inside);
        names.filter_map(|at| roms::game_path(folder, &at)).find(|file| file.is_file())
    }

    /// What a game goes by: its file, or its folder when the file is called the same in every game.
    pub fn place(&self, file: &Path) -> PathBuf {
        let folder = Some(file).filter(|f| self.names(f)).and_then(roms::game_folder);
        folder.unwrap_or_else(|| file.to_path_buf())
    }

    /// The path a text that leaves this PC has to be without: the game's place. Its file when the
    /// place is a whole drive or share, which has no name to look for.
    pub fn private_path(&self, file: &Path) -> PathBuf {
        let place = self.place(file);
        if place.file_name().is_some() { place } else { file.to_path_buf() }
    }
}

/// One game the player added.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PlayerGame {
    /// Its id in the pack, 1 to 16 of a-z and 0-9.
    pub id: String,
    pub name: String,
    pub file: PathBuf,
    /// The console its file is for, when the file says.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub console: String,
}

/// What a `player_games` says. Err: what's wrong with it, for the developer tools.
pub fn read(v: &Value) -> Result<Takes, String> {
    let mut takes: Takes = serde_json::from_value(v.clone()).map_err(|e| format!("It doesn't fit the format: {e}."))?;
    for t in &mut takes.types {
        *t = t.trim().trim_start_matches('.').to_ascii_lowercase();
    }
    takes.types.retain(|t| !t.is_empty());
    if takes.types.is_empty() {
        return Err("\"types\" has to name the file types your program opens, like [\"iso\"].".into());
    }
    // Without one of them every tile would start the program with no game.
    if !takes.args.iter().any(|a| a.contains(GAME) || a.contains(GAME_ID)) {
        return Err(format!("One of its \"args\" has to hold {GAME}, the player's file, or {GAME_ID}, the game's id."));
    }
    Ok(takes)
}

/// The player's games as games of the pack. One whose id the release's own list uses is left out.
pub fn as_games(takes: &Takes, added: &[PlayerGame], own: &[Game]) -> Vec<Game> {
    let free = |g: &&PlayerGame| id_ok(&g.id) && !own.iter().any(|o| o.id == g.id);
    added.iter().filter(free).map(|g| as_game(takes, g)).collect()
}

fn as_game(takes: &Takes, g: &PlayerGame) -> Game {
    let with_id = |list: &[String]| list.iter().map(|x| x.replace(GAME_ID, &g.id)).collect();
    Game {
        id: g.id.clone(),
        name: g.name.clone(),
        args: with_id(&takes.args),
        saves: with_id(&takes.saves),
        console: g.console.clone(),
        file: Some(g.file.clone()),
        ..Default::default()
    }
}

/// Adds a file to the list. False when it's there already. `own`: the ids of the release's own games.
pub fn add(list: &mut Vec<PlayerGame>, own: &[Game], takes: &Takes, file: &Path, name: &str) -> bool {
    let real = real_file(file);
    if list.iter().any(|g| g.file.exists() && same_path(&real_file(&g.file), &real)) {
        return false;
    }
    let place = takes.place(file);
    let own_name = name_of(&place);
    let known: Vec<String> = disc_id(&place).into_iter().chain([hash_id(&own_name)]).collect();
    // The same game, moved to another folder: its play time and saves stay with it. Not by the disc ID
    // alone: disc 2 has the ID of a disc 1 that's on a drive not plugged in now.
    let same_name = |g: &PlayerGame| name_of(&takes.place(&g.file)).to_lowercase() == own_name.to_lowercase();
    let moved = list.iter_mut().find(|g| known.contains(&g.id) && same_name(g) && !g.file.exists());
    if let Some(g) = moved {
        g.file = file.to_path_buf();
        return true;
    }
    let taken = |id: &String| list.iter().any(|g| g.id == *id) || own.iter().any(|g| g.id == *id);
    // A second copy with the same disc ID (a disc 2, a changed game) goes by its file's name, and two
    // files of one name by where they are.
    let by_place = hash_id(&file.to_string_lossy());
    let Some(id) = known.into_iter().chain([by_place]).find(|id| !taken(id)) else { return false };
    let (title, console) = known_as(&place, file);
    let typed = Some(name.trim().to_string()).filter(|n| !n.is_empty());
    let name = typed.unwrap_or(title);
    list.push(PlayerGame { id, name, file: file.to_path_buf(), console });
    true
}

/// The last part of a path, or all of it for a drive.
pub fn name_of(place: &Path) -> String {
    place.file_name().unwrap_or(place.as_os_str()).to_string_lossy().to_string()
}

/// The game and console at a game's place (Takes::place), as far as its files say. The game is
/// called like its file or folder otherwise.
pub fn known_as(place: &Path, file: &Path) -> (String, String) {
    // The scan passes over small disc images, which are rarely games. The player picked this one.
    let size = std::fs::metadata(place).map(|m| m.len()).unwrap_or(0).max(PAST_SCAN_MINIMUM);
    // Some program files say the console of the folder they're in, others (a .bin) look like a disc.
    let by_program = || roms::identify(file, size).filter(|f| f.path == place);
    let found = if place.is_dir() { roms::identify_extracted(place).or_else(by_program) } else { roms::identify(place, size) };
    called(&found.unwrap_or_else(|| roms::by_name_only(place, size)))
}

/// What the window says of a found game: its name, and its console when that's one console
/// ("playstation" is either of two).
fn called(rom: &RomFile) -> (String, String) {
    let title = if rom.title.trim().is_empty() { roms::by_name_only(&rom.path, 0).title } else { rom.title.clone() };
    (title, crate::consoles::console(&rom.system).map(|c| c.id.to_string()).unwrap_or_default())
}

/// Where a file really is, for one that's a link to another. The path as it is when it isn't there.
pub fn real_file(file: &Path) -> PathBuf {
    std::fs::canonicalize(file).unwrap_or_else(|_| file.to_path_buf())
}

/// A game for the window's list.
#[derive(Debug, Clone, PartialEq)]
pub struct Listed {
    /// What the program gets: disc 1 of a game on several.
    pub file: PathBuf,
    pub name: String,
    /// "" when nothing says.
    pub console: String,
    /// What its discs are called, in order. Empty for a game on one disc.
    pub discs: Vec<String>,
}

/// One file the player picked.
pub fn picked(takes: &Takes, file: PathBuf) -> Listed {
    let (name, console) = known_as(&takes.place(&file), &file);
    Listed { file, name, console, discs: vec![] }
}

/// The games in the player's ROM folders that the program opens, from the last scan. A game on several
/// discs is there once. `consoles`: the ones it plays, empty when that isn't known. `others`: the
/// second list of roms::scan_for.
pub fn in_folders(takes: &Takes, consoles: &[String], found: &[RomFile], others: &[RomFile]) -> Vec<Listed> {
    // A recomp of an arcade game takes any file, so `fits` says yes to every console for "arcade".
    let not_arcade = |rom: &RomFile, c: &str| c == "arcade" && !matches!(rom.system.as_str(), "" | "arcade");
    let plays = |rom: &&RomFile| consoles.is_empty() || consoles.iter().any(|c| roms::fits(rom, c) && !not_arcade(rom, c));
    // Each program has its own place for a file: one knows "eboot.bin" by its folder, another opens any .bin.
    let here = |rom: &RomFile| roms::by_name_only(&takes.place(&rom.path), rom.size);
    let others: Vec<RomFile> = others.iter().filter(|rom| takes.opens(&rom.path)).map(here).collect();
    // The program opens its type, so one that doesn't say its console is shown.
    let others = others.iter().filter(|rom| rom.system.is_empty() || plays(rom));
    let mut been = HashSet::new();
    let games = found.iter().filter(plays).chain(others).flat_map(|rom| listed(takes, rom));
    join_discs(takes, games.filter(|g| been.insert(real_file(&g.file))).collect())
}

/// What the program opens of one found game. More than one only for an .m3u it can't open itself.
fn listed(takes: &Takes, rom: &RomFile) -> Vec<Listed> {
    let (name, console) = called(rom);
    if rom.path.is_dir() {
        // An update kept beside its game has a program file too.
        let file = takes.program_in(&rom.path).filter(|_| !roms::is_update(&rom.path));
        return file.map(|file| Listed { file, name, console, discs: vec![] }).into_iter().collect();
    }
    let files = roms::opened_of(&rom.path, &|file| takes.opens(file));
    let one = files.len() == 1;
    let name_of_one = |file: &Path| if one { name.clone() } else { roms::by_name_only(file, 0).title };
    files.into_iter().map(|file| Listed { name: name_of_one(&file), console: console.clone(), discs: listed_discs(&file), file }).collect()
}

/// The discs an .m3u lists, when there are several.
fn listed_discs(file: &Path) -> Vec<String> {
    let is_list = file.extension().is_some_and(|e| e.eq_ignore_ascii_case("m3u"));
    let discs = if is_list { roms::listed_in(file) } else { vec![] };
    if discs.len() > 1 { discs.iter().map(|d| name_of(d)).collect() } else { vec![] }
}

/// What the discs of a game have in common: the folder, the game, the console.
type Set = (PathBuf, String, String);

/// One disc of a game on several.
struct Disc {
    number: u32,
    set: Set,
    /// The game's name, without the disc's number.
    game: String,
    /// What this disc is called.
    called: String,
}

/// Puts the discs of a game together as its disc 1: the program asks for the next one itself. Files
/// that aren't clearly one set stay as they are.
fn join_discs(takes: &Takes, games: Vec<Listed>) -> Vec<Listed> {
    let discs = discs_of(takes, &games);
    let mut sets: BTreeMap<&Set, Vec<(&Disc, usize)>> = BTreeMap::new();
    for (i, disc) in discs.iter().enumerate() {
        let Some(disc) = disc else { continue };
        sets.entry(&disc.set).or_default().push((disc, i));
    }
    let mut out: Vec<Option<Listed>> = games.into_iter().map(Some).collect();
    for mut set in sets.into_values() {
        set.sort_by_key(|(disc, _)| disc.number);
        // Two files with one number are two copies, and without disc 1 there's nothing to start with.
        let each_once = set.windows(2).all(|two| two[0].0.number < two[1].0.number);
        if set.len() < 2 || !each_once || set[0].0.number != 1 {
            continue;
        }
        for (_, later) in &set[1..] {
            out[*later] = None;
        }
        let (first, at) = set[0];
        let Some(game) = &mut out[at] else { continue };
        game.name = first.game.clone();
        game.discs = set.iter().map(|(disc, _)| disc.called.clone()).collect();
    }
    out.into_iter().flatten().collect()
}

/// Which disc each of these is, if one: as its name says, else as the disc itself does (Xbox 360 and
/// GameCube). Reading a disc takes a moment, so it's left out for the only such file of its folder.
fn discs_of(takes: &Takes, games: &[Listed]) -> Vec<Option<Disc>> {
    let places: Vec<PathBuf> = games.iter().map(|g| takes.place(&g.file)).collect();
    let named: Vec<Option<Disc>> = games.iter().zip(&places).map(|(g, place)| disc_by_name(place, &g.console)).collect();
    let asks = |i: &usize| named[*i].is_none() && roms::DISC_NUMBERED.contains(&games[*i].console.as_str());
    let folder = |i: usize| (places[i].parent(), games[i].console.as_str());
    let mut beside: HashMap<_, usize> = HashMap::new();
    (0..games.len()).filter(asks).for_each(|i| *beside.entry(folder(i)).or_default() += 1);
    let read = |i: usize| if asks(&i) && beside[&folder(i)] > 1 { disc_by_itself(&places[i], &games[i]) } else { None };
    let read: Vec<Option<Disc>> = (0..games.len()).map(read).collect();
    named.into_iter().zip(read).map(|(named, read)| named.or(read)).collect()
}

/// "Game (Disc 1).iso", or a folder for each disc: "Game (Disc 1)/game.cue".
fn disc_by_name(place: &Path, console: &str) -> Option<Disc> {
    let folder = place.parent()?;
    let (file, above) = (roms::by_name_only(place, 0).title, name_of(folder));
    let (in_file, in_folder) = (roms::disc_in_name(&file), roms::disc_in_name(&above));
    let number = in_file.as_ref().or(in_folder.as_ref())?.0;
    let called = if in_file.is_some() { name_of(place) } else { format!("{above}/{}", name_of(place)) };
    // "Disc 1.iso" is called like its folder, and "Game/Disc 1/game.iso" like the one above that.
    let by_file = in_file.as_ref().map(|(_, rest)| rest.clone());
    let above = in_folder.map_or(above, |(_, rest)| rest);
    let names = [by_file, Some(above.clone()), folder.parent().map(name_of)];
    let game = names.into_iter().flatten().find(|name| !name.is_empty())?;
    // "Game (Disc 1)" says enough, whatever the file in it is called. "Disc 1" alone can hold any game.
    let by_folder = in_file.is_none() && !above.is_empty();
    let file = if by_folder { String::new() } else { in_file.map_or(file, |(_, rest)| rest).to_lowercase() };
    Some(Disc { number, set: (folder.with_file_name(above), file, console.into()), game, called })
}

fn disc_by_itself(place: &Path, game: &Listed) -> Option<Disc> {
    let (id, number) = roms::set_disc(place, |_| true)?;
    Some(Disc { number, set: (place.parent()?.into(), id, game.console.clone()), game: game.name.clone(), called: name_of(place) })
}

/// The ID on the disc or cartridge as a game's id. The same on every PC and after adding the game
/// again, so its saves and play time are found.
fn disc_id(file: &Path) -> Option<String> {
    let mut id = roms::id_key(&roms::copy_id(file)?).to_ascii_lowercase();
    id.truncate(16);
    Some(id).filter(|id| id_ok(id))
}

/// Stands for an added game's file in a text that leaves this PC.
const HIDDEN: &str = "(the player's file)";

/// A log or a note without where the player's files are and what they're called, as a program may
/// write them: with either slash, doubled ones, a drive in front (Proton) and %20 for a space.
/// `places`: Takes::private_path of each.
pub fn hide_files(text: &str, places: &[PathBuf]) -> String {
    let mut out = text.to_string();
    let plain = plain_form(text);
    // Most games aren't in the text at all, and looking for each part of a path is slow.
    let named = |f: &&Path| {
        let stem = plain_form(&stem_of(f));
        !stem.is_empty() && plain.contains(&stem)
    };
    let files: Vec<&Path> = places.iter().map(PathBuf::as_path).filter(named).collect();
    // Every whole path before any name: a name cut out of another game's path would leave its folders.
    let looks: [fn(&Path) -> Option<String>; 3] = [path_look, name_look, stem_look];
    for look in looks {
        out = hide_all(out, files.iter().filter_map(|f| look(f)).collect());
    }
    out
}

/// Longest first, so a name inside another leaves nothing of the longer one.
fn hide_all(text: String, mut looks: Vec<String>) -> String {
    looks.sort_by_key(|l| std::cmp::Reverse(l.len()));
    looks.iter().fold(text, hide)
}

/// As hide_files, for the files a program's setup asks for, like a BIOS. Their bare names stay: they
/// are often everyday words ("bios"), and a log without those can't be read.
pub fn hide_setup_files(text: &str, files: &[PathBuf]) -> String {
    let paths = files.iter().filter_map(|f| path_look(f)).collect();
    let names = files.iter().filter(|f| f.extension().is_some()).filter_map(|f| name_look(f)).collect();
    hide_all(hide_all(text.to_string(), paths), names)
}

fn plain_form(text: &str) -> String {
    text.to_lowercase().replace("%20", " ")
}

fn stem_of(file: &Path) -> String {
    file.file_stem().unwrap_or_default().to_string_lossy().to_string()
}

fn part_look(part: &str) -> String {
    regex_lite::escape(part).replace(' ', "(?: |%20)")
}

fn path_look(file: &Path) -> Option<String> {
    let full = file.to_string_lossy();
    let path = full.split(['/', '\\']).map(part_look).collect::<Vec<_>>().join(r"[\\/]+");
    Some(format!(r"(?:\b[a-z]:)?{path}"))
}

/// A very short name is left alone: it would be cut out of ordinary words.
fn long_enough(name: &str) -> bool {
    name.chars().count() > 3
}

fn name_look(file: &Path) -> Option<String> {
    let name = file.file_name()?.to_string_lossy();
    Some(part_look(&name)).filter(|_| long_enough(&name))
}

/// Its name without the type is what a save or a window title is called.
fn stem_look(file: &Path) -> Option<String> {
    let stem = stem_of(file);
    Some(part_look(&stem)).filter(|_| long_enough(&stem))
}

fn hide(text: String, look: &String) -> String {
    match regex_lite::Regex::new(&format!("(?i){look}")) {
        Ok(found) => found.replace_all(&text, HIDDEN).into_owned(),
        Err(_) => text,
    }
}

fn hash_id(text: &str) -> String {
    use sha2::{Digest, Sha256};
    let sum = Sha256::digest(text.to_lowercase().as_bytes());
    sum.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn takes() -> Takes {
        read(&json!({ "types": [".ISO", "rvz"], "args": ["-e", "{game}", "--card={data}/{game_id}"], "saves": ["{data}/cards/{game_id}"] })).unwrap()
    }

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-player-games-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A GameCube image's header, made up: the disc's ID, then the mark of a GameCube disc.
    fn disc(file: &Path, id: &str) {
        let mut b = vec![0u8; 0x440];
        b[..6].copy_from_slice(id.as_bytes());
        b[0x1c..0x20].copy_from_slice(&[0xc2, 0x33, 0x9f, 0x3d]);
        std::fs::write(file, b).unwrap();
    }

    #[test]
    fn a_file_type_counts_in_any_letter_case() {
        assert!(takes().opens(Path::new("a/Game.Iso")));
        assert!(!takes().opens(Path::new("a/Game.txt")));
        assert!(!takes().opens(Path::new("a/Game")));
    }

    #[test]
    fn it_has_to_name_a_file_type() {
        assert!(read(&json!({ "types": [], "args": ["{game}"] })).unwrap_err().contains("types"));
    }

    #[test]
    fn its_args_have_to_hold_the_file_or_the_id() {
        assert!(read(&json!({ "types": ["iso"], "args": ["-b"] })).unwrap_err().contains("{game}"));
    }

    /// Of a program that installs its games and starts them by their ID.
    fn by_id() -> Takes {
        read(&json!({ "types": ["eboot.bin"], "args": ["-r", "{game_id}"] })).unwrap()
    }

    #[test]
    fn a_ps_vita_game_can_start_by_its_id_alone() {
        let d = folder("vita");
        crate::roms::tests::vita_folder(&d.join("PCSE00001"), "Koi Pond", "PCSE00001", "gd");
        let mut list = vec![];
        add(&mut list, &[], &by_id(), &d.join("PCSE00001/eboot.bin"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!((list[0].name.as_str(), list[0].console.as_str()), ("Koi Pond", "vita"));
        assert_eq!(as_games(&by_id(), &list, &[])[0].args, ["-r", "pcse00001"]);
    }

    #[test]
    fn a_game_that_says_no_id_starts_with_the_one_made_from_its_name() {
        let d = folder("no-id");
        let mut list = vec![];
        add(&mut list, &[], &by_id(), &plain_game(&d.join("Koi Pond")), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(as_games(&by_id(), &list, &[])[0].args, ["-r", &hash_id("koi pond")]);
    }

    #[test]
    fn each_game_has_its_own_id_in_its_args_and_saves() {
        let added = [PlayerGame { id: "gabc01".into(), name: "One".into(), file: "/g/one.iso".into(), console: "gc".into() }];
        let games = as_games(&takes(), &added, &[]);
        assert_eq!(games[0].args, ["-e", "{game}", "--card={data}/gabc01"]);
        assert_eq!(games[0].saves, ["{data}/cards/gabc01"]);
        assert_eq!(games[0].file, Some(PathBuf::from("/g/one.iso")));
    }

    #[test]
    fn a_game_of_the_releases_own_list_keeps_its_id() {
        let own = [Game { id: "one".into(), name: "Own".into(), ..Default::default() }];
        let added = [PlayerGame { id: "one".into(), name: "Added".into(), ..Default::default() }];
        assert!(as_games(&takes(), &added, &own).is_empty());
    }

    #[test]
    fn a_disc_goes_by_the_id_on_it() {
        let d = folder("disc");
        disc(&d.join("one.iso"), "GABC01");
        let mut list = vec![];
        assert!(add(&mut list, &[], &takes(), &d.join("one.iso"), "My Game"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!((list[0].id.as_str(), list[0].name.as_str(), list[0].console.as_str()), ("gabc01", "My Game", "gc"));
    }

    #[test]
    fn the_same_file_is_added_once() {
        let d = folder("once");
        disc(&d.join("one.iso"), "GABC01");
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("one.iso"), "");
        let again = add(&mut list, &[], &takes(), &d.join("one.iso"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert!(!again);
        assert_eq!(list.len(), 1);
    }

    #[test]
    fn a_second_file_with_the_same_disc_id_is_a_game_of_its_own() {
        let d = folder("second");
        disc(&d.join("one.iso"), "GABC01");
        disc(&d.join("two.iso"), "GABC01");
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("one.iso"), "");
        assert!(add(&mut list, &[], &takes(), &d.join("two.iso"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.len(), 2);
        assert_ne!(list[0].id, list[1].id);
        assert!(id_ok(&list[1].id));
    }

    #[test]
    fn a_moved_disc_is_the_same_game() {
        let d = folder("moved");
        disc(&d.join("one.iso"), "GABC01");
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("one.iso"), "My Name");
        std::fs::create_dir_all(d.join("new")).unwrap();
        std::fs::rename(d.join("one.iso"), d.join("new/one.iso")).unwrap();
        assert!(add(&mut list, &[], &takes(), &d.join("new/one.iso"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].name.as_str(), list[0].file.as_path()), ("My Name", d.join("new/one.iso").as_path()));
    }

    #[test]
    fn a_second_disc_leaves_the_first_alone_while_its_drive_is_away() {
        let d = folder("disc-away");
        disc(&d.join("Disc 1.iso"), "GABC01");
        disc(&d.join("Disc 2.iso"), "GABC01");
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("Disc 1.iso"), "");
        std::fs::remove_file(d.join("Disc 1.iso")).unwrap();
        assert!(add(&mut list, &[], &takes(), &d.join("Disc 2.iso"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.iter().map(|g| g.file.clone()).collect::<Vec<_>>(), [d.join("Disc 1.iso"), d.join("Disc 2.iso")]);
    }

    #[test]
    fn a_moved_file_that_says_nothing_is_the_same_game() {
        let d = folder("moved-plain");
        std::fs::create_dir_all(d.join("new")).unwrap();
        std::fs::write(d.join("Some Game.iso"), b"nothing").unwrap();
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("Some Game.iso"), "");
        std::fs::rename(d.join("Some Game.iso"), d.join("new/Some Game.iso")).unwrap();
        assert!(add(&mut list, &[], &takes(), &d.join("new/Some Game.iso"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].id.clone(), list[0].file.clone()), (hash_id("some game.iso"), d.join("new/Some Game.iso")));
    }

    #[test]
    fn two_files_of_one_name_are_two_games() {
        let d = folder("one-name");
        std::fs::create_dir_all(d.join("b")).unwrap();
        for file in ["Game.iso", "b/Game.iso"] {
            std::fs::write(d.join(file), b"nothing").unwrap();
        }
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("Game.iso"), "");
        assert!(add(&mut list, &[], &takes(), &d.join("b/Game.iso"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_ne!(list[0].id, list[1].id);
    }

    // On Linux Game.iso and GAME.iso are two files, everywhere else one.
    #[test]
    fn another_spelling_of_the_same_path_adds_nothing_but_on_linux() {
        let d = folder("spelling");
        std::fs::write(d.join("one.iso"), b"nothing").unwrap();
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("one.iso"), "");
        let added = add(&mut list, &[], &takes(), &d.join("ONE.iso"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(added, cfg!(target_os = "linux"));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_file_in_the_list_adds_nothing() {
        let d = folder("link");
        std::fs::write(d.join("one.iso"), b"nothing").unwrap();
        std::os::unix::fs::symlink(d.join("one.iso"), d.join("alias.iso")).unwrap();
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("one.iso"), "");
        let added = add(&mut list, &[], &takes(), &d.join("alias.iso"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert!(!added);
    }

    /// What the window lists for a program after a scan of this folder, which goes away with it.
    fn scanned(d: PathBuf, takes: &Takes, consoles: &[&str]) -> Vec<Listed> {
        let (found, others) = roms::scan_for(std::slice::from_ref(&d), &|file| takes.opens(file));
        let consoles: Vec<String> = consoles.iter().map(|c| c.to_string()).collect();
        let list = in_folders(takes, &consoles, &found, &others);
        let _ = std::fs::remove_dir_all(&d);
        list
    }

    /// A folder with files that say nothing.
    fn with_files(name: &str, files: &[&str]) -> PathBuf {
        let d = folder(name);
        for file in files {
            std::fs::create_dir_all(d.join(file).parent().unwrap()).unwrap();
            std::fs::write(d.join(file), b"nothing").unwrap();
        }
        d
    }

    fn names(list: &[Listed]) -> Vec<&str> {
        let mut names: Vec<&str> = list.iter().map(|g| g.name.as_str()).collect();
        names.sort_unstable();
        names
    }

    #[test]
    fn a_game_on_several_discs_is_one_game_that_starts_with_disc_1() {
        let d = with_files("set", &["Koi Pond (Disc 2).iso", "Koi Pond (Disc 1).iso", "Koi Pond (Disc 3).iso"]);
        let list = scanned(d.clone(), &takes(), &[]);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].name.as_str(), &list[0].file), ("Koi Pond", &d.join("Koi Pond (Disc 1).iso")));
        assert_eq!(list[0].discs, ["Koi Pond (Disc 1).iso", "Koi Pond (Disc 2).iso", "Koi Pond (Disc 3).iso"]);
    }

    #[test]
    fn without_disc_1_each_disc_is_a_game_with_its_own_name() {
        let list = scanned(with_files("no-first", &["Koi Pond (Disc 2).iso", "Koi Pond (Disc 3).iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond (Disc 2)", "Koi Pond (Disc 3)"]);
    }

    #[test]
    fn two_files_of_one_disc_number_join_nothing() {
        let list = scanned(with_files("twice", &["Koi Pond (Disc 1).iso", "Koi Pond [Disk 1].iso", "Koi Pond (Disc 2).iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond (Disc 1)", "Koi Pond (Disc 2)", "Koi Pond [Disk 1]"]);
    }

    #[test]
    fn two_regions_of_a_game_stay_two_games() {
        let list = scanned(with_files("regions", &["Koi Pond (USA) (Disc 1).iso", "Koi Pond (USA) (Disc 2).iso", "Koi Pond (Europe).iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond (Europe)", "Koi Pond (USA)"]);
    }

    #[test]
    fn discs_in_two_folders_are_not_one_set() {
        let list = scanned(with_files("apart", &["a/Koi Pond (Disc 1).iso", "b/Koi Pond (Disc 2).iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond (Disc 1)", "Koi Pond (Disc 2)"]);
    }

    #[test]
    fn a_folder_for_each_disc_is_one_game_too() {
        let list = scanned(with_files("folders", &["Koi Pond (Disc 1)/image.iso", "Koi Pond (Disc 2)/image.iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond"]);
        assert_eq!(list[0].discs, ["Koi Pond (Disc 1)/image.iso", "Koi Pond (Disc 2)/image.iso"]);
    }

    #[test]
    fn the_folders_of_the_discs_count_whatever_the_files_are_called() {
        let list = scanned(with_files("folders-other", &["Koi Pond (Disc 1)/first.iso", "Koi Pond (Disc 2)/second.iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond"]);
    }

    #[test]
    fn two_games_in_folders_called_only_disc_1_and_disc_2_stay_two() {
        let list = scanned(with_files("folders-bare", &["Disc 1/Koi Pond.iso", "Disc 2/Marble.iso"]), &takes(), &[]);
        assert_eq!(list.len(), 2);
    }

    #[test]
    fn discs_named_only_by_their_number_go_by_the_folder_above() {
        let files = ["Koi Pond/Disc 1.iso", "Koi Pond/Disc 2.iso", "Marble/Disc 1/image.iso", "Marble/Disc 2/image.iso"];
        assert_eq!(names(&scanned(with_files("numbers", &files), &takes(), &[])), ["Koi Pond", "Marble"]);
    }

    fn rom(path: PathBuf, system: &str) -> RomFile {
        RomFile { system: system.into(), ..roms::by_name_only(&path, 0) }
    }

    fn x360_disc(file: PathBuf, title: u32, number: u8) -> RomFile {
        std::fs::write(&file, roms::tests::x360_iso(&roms::tests::xex_disc_of(title, number, 2))).unwrap();
        rom(file, "x360")
    }

    #[test]
    fn discs_whose_names_say_nothing_say_it_themselves() {
        let d = folder("silent");
        let found = [x360_disc(d.join("b.iso"), 0x4D53_07FA, 2), x360_disc(d.join("a.iso"), 0x4D53_07FA, 1), x360_disc(d.join("c.iso"), 0x4541_07EC, 2)];
        let list = in_folders(&takes(), &[], &found, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(names(&list), ["a", "c"]);
        assert_eq!(list.iter().find(|g| g.name == "a").unwrap().discs, ["a.iso", "b.iso"]);
    }

    #[test]
    fn games_on_one_disc_each_are_never_a_set() {
        let d = folder("singles");
        disc(&d.join("a.iso"), "GABC01");
        disc(&d.join("b.iso"), "GXYZ01");
        let list = in_folders(&takes(), &[], &[rom(d.join("a.iso"), "gc"), rom(d.join("b.iso"), "gc")], &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(names(&list), ["a", "b"]);
    }

    fn takes_types(types: &[&str]) -> Takes {
        read(&json!({ "types": types, "args": ["{game}"] })).unwrap()
    }

    /// An .m3u with two discs, each a .cue with its .bin.
    fn with_list(name: &str) -> PathBuf {
        let d = with_files(name, &["Koi Pond (Disc 1).bin", "Koi Pond (Disc 2).bin"]);
        for disc in ["Koi Pond (Disc 1)", "Koi Pond (Disc 2)"] {
            std::fs::write(d.join(format!("{disc}.cue")), format!("FILE \"{disc}.bin\" BINARY\n  TRACK 01 MODE2/2352\n")).unwrap();
        }
        std::fs::write(d.join("Koi Pond.m3u"), "Koi Pond (Disc 1).cue\nKoi Pond (Disc 2).cue\n").unwrap();
        d
    }

    #[test]
    fn a_list_of_discs_the_program_opens_is_what_it_gets() {
        let d = with_list("list");
        let list = scanned(d.clone(), &takes_types(&["m3u", "cue", "bin"]), &[]);
        assert_eq!(list.iter().map(|g| &g.file).collect::<Vec<_>>(), [&d.join("Koi Pond.m3u")]);
        assert_eq!(list[0].discs, ["Koi Pond (Disc 1).cue", "Koi Pond (Disc 2).cue"]);
    }

    #[test]
    fn of_a_list_the_program_cant_open_it_gets_the_discs() {
        for kind in ["cue", "bin"] {
            let d = with_list(&format!("no-list-{kind}"));
            let list = scanned(d.clone(), &takes_types(&[kind]), &[]);
            assert_eq!(names(&list), ["Koi Pond"]);
            assert_eq!((&list[0].file, list[0].discs.len()), (&d.join(format!("Koi Pond (Disc 1).{kind}")), 2));
        }
    }

    #[test]
    fn a_file_type_the_scan_has_no_use_for_is_listed() {
        let list = scanned(with_files("other-type", &["Koi Pond.cso", "psp/Marble.cso", "notes.txt"]), &takes_types(&["cso"]), &["psp"]);
        assert_eq!(names(&list), ["Koi Pond", "Marble"]);
        assert_eq!(list.iter().map(|g| (g.name.as_str(), g.console.as_str())).collect::<BTreeMap<_, _>>(), BTreeMap::from([("Koi Pond", ""), ("Marble", "psp")]));
    }

    #[test]
    fn a_game_for_another_console_is_not_listed() {
        let list = scanned(with_files("consoles", &["ps2/Koi Pond.iso", "psp/Marble.iso", "Sky Racer.iso"]), &takes(), &["psp"]);
        assert_eq!(names(&list), ["Marble", "Sky Racer"]);
    }

    #[test]
    fn a_program_for_arcade_games_gets_no_game_for_another_console() {
        let roms = [rom("Koi Pond.zip".into(), "gba"), rom("Marble.zip".into(), "arcade"), rom("Sky Racer.zip".into(), "")];
        let list = in_folders(&takes_types(&["zip"]), &["arcade".into()], &roms, &[]);
        assert_eq!(names(&list), ["Marble", "Sky Racer"]);
    }

    #[test]
    fn another_program_doesnt_change_what_a_program_lists() {
        let d = with_files("two-programs", &["Koi Pond/game.cso"]);
        let (by_folder, any) = (takes_types(&["game.cso"]), takes_types(&["cso"]));
        let (found, others) = roms::scan_for(std::slice::from_ref(&d), &|file| by_folder.opens(file) || any.opens(file));
        let list = |takes: &Takes| in_folders(takes, &[], &found, &others).into_iter().map(|g| (g.name, g.file)).collect::<Vec<_>>();
        let (first, second) = (list(&by_folder), list(&any));
        let _ = std::fs::remove_dir_all(&d);
        let file = d.join("Koi Pond/game.cso");
        assert_eq!((first, second), (vec![("Koi Pond".to_string(), file.clone())], vec![("game".to_string(), file)]));
    }

    #[test]
    fn a_program_that_names_no_console_gets_every_file_it_opens() {
        let list = scanned(with_files("no-consoles", &["ps2/Koi Pond.iso", "psp/Marble.iso"]), &takes(), &[]);
        assert_eq!(names(&list), ["Koi Pond", "Marble"]);
    }

    #[test]
    fn what_is_no_game_for_sure_is_not_listed() {
        let list = scanned(with_files("leftovers", &["README.md", "._Koi Pond.iso", "Koi Pond.iso"]), &takes_types(&["md", "iso"]), &[]);
        assert_eq!(names(&list), ["Koi Pond"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_with_a_file_and_a_link_to_it_has_one_game() {
        let d = with_files("link-in", &["one.iso"]);
        std::os::unix::fs::symlink(d.join("one.iso"), d.join("alias.iso")).unwrap();
        assert_eq!(scanned(d, &takes(), &[]).len(), 1);
    }

    #[test]
    fn a_file_that_says_nothing_goes_by_its_name() {
        let d = folder("plain");
        std::fs::write(d.join("Some Game.iso"), b"nothing").unwrap();
        let mut list = vec![];
        add(&mut list, &[], &takes(), &d.join("Some Game.iso"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list[0].id, hash_id("some game.iso"));
        assert_eq!(list[0].name, "Some Game");
    }

    fn by_name() -> Takes {
        read(&json!({ "types": ["iso", "eboot.bin"], "args": ["{game}"] })).unwrap()
    }

    /// An extracted game that doesn't say what it is.
    fn plain_game(folder: &Path) -> PathBuf {
        std::fs::create_dir_all(folder).unwrap();
        std::fs::write(folder.join("eboot.bin"), b"nothing").unwrap();
        folder.join("eboot.bin")
    }

    #[test]
    fn extracted_games_are_listed_with_the_file_that_starts_them() {
        let d = with_files("extracted", &["Sky Racer/eboot.bin", "Marble/PS3_GAME/USRDIR/eboot.bin", "Tide/default.xex"]);
        roms::tests::vita_folder(&d.join("PCSE00001"), "Koi Pond", "PCSE00001", "gd");
        let list = scanned(d.clone(), &takes_types(&["eboot.bin", "default.xex"]), &[]);
        let mut files: Vec<(&str, &Path)> = list.iter().map(|g| (g.name.as_str(), g.file.strip_prefix(&d).unwrap())).collect();
        files.sort_unstable();
        let want = [("Koi Pond", "PCSE00001/eboot.bin"), ("Marble", "Marble/PS3_GAME/USRDIR/eboot.bin"), ("Sky Racer", "Sky Racer/eboot.bin"), ("Tide", "Tide/default.xex")];
        assert_eq!(files, want.map(|(name, file)| (name, Path::new(file))));
    }

    #[test]
    fn a_ps_vita_update_beside_its_game_is_left_out() {
        let d = folder("vita-update");
        roms::tests::vita_folder(&d.join("app/PCSE00001"), "Koi Pond", "PCSE00001", "gd");
        roms::tests::vita_folder(&d.join("patch/PCSE00001"), "Koi Pond", "PCSE00001", "gp");
        let list = scanned(d.clone(), &by_name(), &[]);
        assert_eq!(list.iter().map(|g| &g.file).collect::<Vec<_>>(), [&d.join("app/PCSE00001/eboot.bin")]);
    }

    #[test]
    fn a_whole_file_name_counts_in_any_letter_case() {
        assert!(by_name().opens(Path::new("a/EBOOT.BIN")));
        assert!(!by_name().opens(Path::new("a/data.bin")));
        assert!(by_name().opens(Path::new("a/Game.iso")));
    }

    #[test]
    fn an_extracted_game_goes_by_its_title_and_id() {
        let d = folder("title");
        crate::roms::tests::ps4_folder(&d.join("Some Folder"), "Marble Harbor", "CUSA00001");
        let mut list = vec![];
        add(&mut list, &[], &by_name(), &d.join("Some Folder/eboot.bin"), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!((list[0].id.as_str(), list[0].name.as_str(), list[0].console.as_str()), ("cusa00001", "Marble Harbor", "ps4"));
    }

    #[test]
    fn extracted_games_that_say_nothing_go_by_their_folders() {
        let d = folder("by-folder");
        let mut list = vec![];
        for name in ["One 1.5", "Two"] {
            add(&mut list, &[], &by_name(), &plain_game(&d.join(name)), "");
        }
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["One 1.5", "Two"]);
        assert_eq!(list.iter().map(|g| g.id.clone()).collect::<Vec<_>>(), [hash_id("one 1.5"), hash_id("two")]);
    }

    #[test]
    fn an_extracted_xbox_360_game_has_its_console_by_a_whole_name_too() {
        let d = folder("xex");
        let file = d.join("Marble/default.xex");
        std::fs::create_dir_all(d.join("Marble")).unwrap();
        std::fs::write(&file, b"nothing").unwrap();
        let takes = read(&json!({ "types": ["default.xex"], "args": ["{game}"] })).unwrap();
        let known = known_as(&takes.place(&file), &file);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(known, ("Marble".to_string(), "x360".to_string()));
    }

    #[test]
    fn a_ps3_disc_goes_by_the_folder_above_ps3_game() {
        let d = folder("ps3");
        let mut list = vec![];
        add(&mut list, &[], &by_name(), &plain_game(&d.join("Marble/PS3_GAME/USRDIR")), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!((list[0].name.as_str(), list[0].id.clone()), ("Marble", hash_id("marble")));
    }

    #[test]
    fn a_moved_game_folder_is_the_same_game() {
        let d = folder("moved-folder");
        let mut list = vec![];
        add(&mut list, &[], &by_name(), &plain_game(&d.join("Marble")), "My Name");
        std::fs::create_dir_all(d.join("new")).unwrap();
        std::fs::rename(d.join("Marble"), d.join("new/Marble")).unwrap();
        assert!(add(&mut list, &[], &by_name(), &d.join("new/Marble/eboot.bin"), ""));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].name.as_str(), list[0].file.as_path()), ("My Name", d.join("new/Marble/eboot.bin").as_path()));
    }

    #[test]
    fn another_game_does_not_take_the_place_of_one_whose_drive_is_away() {
        let d = folder("folder-away");
        let mut list = vec![];
        add(&mut list, &[], &by_name(), &plain_game(&d.join("One")), "");
        std::fs::remove_dir_all(d.join("One")).unwrap();
        add(&mut list, &[], &by_name(), &plain_game(&d.join("Two")), "");
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(list.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["One", "Two"]);
    }

    #[test]
    fn an_update_beside_its_game_is_not_listed() {
        let d = folder("update");
        crate::roms::tests::ps4_folder(&d.join("CUSA00001"), "Marble Harbor", "CUSA00001");
        crate::roms::tests::ps4_folder(&d.join("CUSA00001-UPDATE"), "Marble Harbor", "CUSA00001");
        let update = crate::roms::tests::sfo_of(&[("CATEGORY", "gp"), ("TITLE", "Marble Harbor"), ("TITLE_ID", "CUSA00001")]);
        std::fs::write(d.join("CUSA00001-UPDATE/sce_sys/param.sfo"), update).unwrap();
        let list = scanned(d.clone(), &by_name(), &[]);
        assert_eq!(list.iter().map(|g| &g.file).collect::<Vec<_>>(), [&d.join("CUSA00001/eboot.bin")]);
    }

    #[cfg(unix)]
    #[test]
    fn a_backslash_in_a_files_name_is_part_of_it_but_on_windows() {
        assert_eq!(name_of(Path::new("/g/odd\\name.iso")), "odd\\name.iso");
    }

    fn hidden(text: &str, file: &str) -> String {
        hide_files(text, &[file.into()])
    }

    #[test]
    fn a_setup_files_path_and_name_are_hidden_but_not_the_word() {
        let said = hide_setup_files("bios: /home/me/dumps/bios.bin, bios.bin is fine", &["/home/me/dumps/bios.bin".into()]);
        assert_eq!(said, format!("bios: {HIDDEN}, {HIDDEN} is fine"));
    }

    #[test]
    fn a_setup_folder_is_hidden_by_its_path_only() {
        let said = hide_setup_files("firmware from /home/me/firmware", &["/home/me/firmware".into()]);
        assert_eq!(said, format!("firmware from {HIDDEN}"));
    }

    #[test]
    fn a_setup_folder_whose_name_starts_like_another_is_hidden_whole() {
        let said = hide_setup_files("from /home/me/firm-two", &["/home/me/firm".into(), "/home/me/firm-two".into()]);
        assert_eq!(said, format!("from {HIDDEN}"));
    }

    #[test]
    fn a_files_whole_path_is_hidden() {
        assert_eq!(hidden("-e \"/home/me/My Games/Marble (EU).iso\" -b", "/home/me/My Games/Marble (EU).iso"), format!("-e \"{HIDDEN}\" -b"));
    }

    #[test]
    fn a_path_as_proton_and_settings_files_write_it_is_hidden() {
        let file = "/home/me/Games/Marble.iso";
        assert_eq!(hidden("Z:\\home\\me\\Games\\Marble.iso", file), HIDDEN);
        assert_eq!(hidden("Z:\\\\home\\\\me\\\\Games\\\\Marble.iso", file), HIDDEN);
    }

    #[test]
    fn a_path_as_a_web_address_is_hidden() {
        assert_eq!(hidden("file:///g/My%20Games/Marble%20Run.iso", "/g/My Games/Marble Run.iso"), format!("file:{HIDDEN}"));
    }

    #[test]
    fn a_files_name_alone_is_hidden_in_any_case() {
        assert_eq!(hidden("opened MARBLE.ISO, wrote marble.sav", "/g/Marble.iso"), format!("opened {HIDDEN}, wrote {HIDDEN}.sav"));
    }

    #[test]
    fn a_game_folder_is_hidden_with_its_name() {
        assert_eq!(hidden("reading /g/Marble Harbor/sce_sys/param.sfo of Marble Harbor", "/g/Marble Harbor"), format!("reading {HIDDEN}/sce_sys/param.sfo of {HIDDEN}"));
    }

    #[test]
    fn a_very_short_folder_name_stays_in_other_words() {
        assert_eq!(hidden("logo of /games/Go/eboot.bin", "/games/Go"), "logo of (the player's file)/eboot.bin");
    }

    #[test]
    fn a_game_right_on_a_drive_is_hidden_by_its_file() {
        assert_eq!(by_name().private_path(Path::new("/eboot.bin")), Path::new("/eboot.bin"));
        assert_eq!(by_name().private_path(Path::new("/games/Marble/eboot.bin")), Path::new("/games/Marble"));
    }

    #[test]
    fn a_very_short_name_stays_in_other_words() {
        assert_eq!(hidden("fog.iso: foggy", "/g/fog.iso"), format!("{HIDDEN}: foggy"));
    }

    #[test]
    fn a_name_inside_another_games_path_leaves_none_of_its_folders() {
        let long = "/home/me/a much longer way to it/Marble.iso";
        let places = [long, "/home/me/Private/Marble 2.iso"].map(PathBuf::from);
        assert_eq!(hide_files("ran /home/me/Private/Marble 2.iso", &places), format!("ran {HIDDEN}"));
    }

    #[test]
    fn a_text_without_the_players_files_stays_as_it_is() {
        assert_eq!(hidden("Graphics: 60 fps", "/g/Marble.iso"), "Graphics: 60 fps");
    }
}
