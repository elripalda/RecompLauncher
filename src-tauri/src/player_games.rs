//! Games the player adds to a program that plays files of their own. The program's
//! recomplauncher.json says what it takes (`"player_games"`), and the list is kept on its install
//! (`Installed::player_games`). From there on each one is a game of a pack (games.rs): its own tile,
//! play time and saves. The files stay where the player keeps them; only where they are is kept.

use crate::games::{id_ok, Game};
use crate::library::same_path;
use serde::{Deserialize, Serialize};
use serde_json::Value;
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

    /// What a game goes by: its file, or its folder when the file is called the same in every game.
    pub fn place(&self, file: &Path) -> PathBuf {
        let folder = Some(file).filter(|f| self.names(f)).and_then(crate::roms::game_folder);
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
    let folder = place.is_dir();
    // The scan passes over small disc images, which are rarely games. The player picked this one.
    let size = std::fs::metadata(place).map(|m| m.len()).unwrap_or(0).max(PAST_SCAN_MINIMUM);
    // Some program files say the console of the folder they're in, others (a .bin) look like a disc.
    let by_program = || crate::roms::identify(file, size).filter(|f| f.path == place);
    let found = if folder { crate::roms::identify_extracted(place).or_else(by_program) } else { crate::roms::identify(place, size) };
    let title = found.as_ref().map(|f| f.title.clone()).filter(|t| !t.trim().is_empty());
    // A folder's name has no type to leave out: "Game 1.5".
    let stem = if folder { name_of(place) } else { place.file_stem().unwrap_or_default().to_string_lossy().to_string() };
    // "playstation" is either of two consoles: then none is named.
    let console = found.map(|f| f.system).filter(|s| s != "playstation").unwrap_or_default();
    (title.unwrap_or(stem), console)
}

/// Where a file really is, for one that's a link to another. The path as it is when it isn't there.
pub fn real_file(file: &Path) -> PathBuf {
    std::fs::canonicalize(file).unwrap_or_else(|_| file.to_path_buf())
}

/// The files of a folder, and of those in it, that the program opens. Hidden folders are left out,
/// and so are those in it that can't be read: a drive has some of the system's own. The program files
/// of an update or DLC kept beside its game are left out too.
pub fn files_in(folder: &Path, takes: &Takes) -> std::io::Result<Vec<PathBuf>> {
    std::fs::read_dir(folder)?;
    let mut out = vec![];
    let mut been = std::collections::HashSet::new();
    let mut pending = vec![folder.to_path_buf()];
    let game = |file: &Path| takes.opens(file) && !(takes.names(file) && crate::roms::is_update(&takes.place(file)));
    while let Some(dir) = pending.pop() {
        // A link back up would go round forever.
        if !been.insert(real_file(&dir)) {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for path in entries.flatten().map(|e| e.path()) {
            let hidden = path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
            if path.is_dir() && !hidden {
                pending.push(path);
            } else if path.is_file() && !hidden && game(&path) && been.insert(real_file(&path)) {
                out.push(path);
            }
        }
    }
    Ok(out)
}

/// The ID on the disc or cartridge as a game's id. The same on every PC and after adding the game
/// again, so its saves and play time are found.
fn disc_id(file: &Path) -> Option<String> {
    let mut id = crate::roms::id_key(&crate::roms::copy_id(file)?).to_ascii_lowercase();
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
        let mut found: Vec<String> = files.iter().filter_map(|f| look(f)).collect();
        // Longest first, so a name inside another leaves nothing of the longer one.
        found.sort_by_key(|l| std::cmp::Reverse(l.len()));
        out = found.iter().fold(out, hide);
    }
    out
}

/// As hide_files, for the files a program's setup asks for, like a BIOS. Their bare names stay: they
/// are often everyday words ("bios"), and a log without those can't be read.
pub fn hide_setup_files(text: &str, files: &[PathBuf]) -> String {
    let paths = files.iter().filter_map(|f| path_look(f));
    let names = files.iter().filter(|f| f.extension().is_some()).filter_map(|f| name_look(f));
    let looks: Vec<String> = paths.chain(names).collect();
    looks.iter().fold(text.to_string(), hide)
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

    #[cfg(unix)]
    #[test]
    fn a_folder_with_a_file_and_a_link_to_it_has_one_game() {
        let d = folder("link-in");
        std::fs::write(d.join("one.iso"), b"nothing").unwrap();
        std::os::unix::fs::symlink(d.join("one.iso"), d.join("alias.iso")).unwrap();
        let found = files_in(&d, &takes()).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found.len(), 1);
    }

    #[test]
    fn a_folder_that_cant_be_read_says_so() {
        assert!(files_in(Path::new("/not/here"), &takes()).is_err());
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
    fn a_ps_vita_update_beside_its_game_is_left_out() {
        let d = folder("vita-update");
        crate::roms::tests::vita_folder(&d.join("app/PCSE00001"), "Koi Pond", "PCSE00001", "gd");
        crate::roms::tests::vita_folder(&d.join("patch/PCSE00001"), "Koi Pond", "PCSE00001", "gp");
        let files = files_in(&d, &by_name()).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(files, [d.join("app/PCSE00001/eboot.bin")]);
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
        let found = files_in(&d, &by_name()).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found, [d.join("CUSA00001/eboot.bin")]);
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
