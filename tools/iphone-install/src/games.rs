//! The player's own copies of games, from this computer into the games on their iPhone.
//!
//! RecompLauncher on an iPhone keeps each game and its files in its own Documents, which a computer
//! can open on any app that shares them, whoever signed it (this program, AltStore or SideStore).

use crate::setup::Stopped;
use crate::{phone, say};
use idevice::afc::opcode::AfcFopenMode;
use idevice::afc::AfcClient;
use idevice::house_arrest::HouseArrestClient;
use idevice::installation_proxy::InstallationProxyClient;
use idevice::provider::IdeviceProvider;
use idevice::{IdeviceError, IdeviceService};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tokio::io::AsyncReadExt;

const LAUNCHER: &str = "com.recomplauncher.app";
/// Where the iPhone app keeps its games, each a folder named for the game's id (RLGames.m).
const GAMES: &str = "/Documents/Applications";
/// The file being sent goes by this name until it's whole, so a game never finds half of one. What
/// a send that was cut short left behind goes the next time the games are looked at.
const PART: &str = "sending.rlpart";
const CHUNK: usize = 1 << 20;

/// The files of a game: where it looks for the player's copy, and keeps its saves.
fn documents(game: &str) -> String {
    format!("/Documents/Data/Application/{game}/Documents")
}

/// The iPhone app's id: its own, or with the team of whoever signed it at the end.
fn is_launcher(id: &str) -> bool {
    let Some(rest) = id.strip_prefix(LAUNCHER) else { return false };
    let team = rest.strip_prefix('.').is_some_and(|t| t.len() == 10 && t.chars().all(|c| c.is_ascii_alphanumeric()));
    rest.is_empty() || team
}

/// The iPhone app's shared files. None when RecompLauncher isn't on this iPhone.
async fn open(provider: &dyn IdeviceProvider) -> Result<Option<AfcClient>, IdeviceError> {
    let apps = InstallationProxyClient::connect(provider).await?.get_apps(Some("User"), None).await?;
    let mut ours: Vec<&String> = apps.keys().filter(|id| is_launcher(id)).collect();
    ours.sort();
    let Some(id) = ours.first() else { return Ok(None) };
    Ok(Some(HouseArrestClient::connect(provider).await?.vend_documents(id.as_str()).await?))
}

/// The games on the iPhone and the files each one has. Null when RecompLauncher isn't on it.
pub async fn list(phone: &str) -> Value {
    let Some(provider) = phone::provider(phone).await else { return Value::Null };
    match open(&provider).await {
        Ok(Some(mut afc)) => json!(games_in(&mut afc).await),
        _ => Value::Null,
    }
}

async fn games_in(afc: &mut AfcClient) -> Vec<Value> {
    let mut games = Vec::new();
    for app in afc.list_dir(GAMES).await.unwrap_or_default() {
        let Some(id) = app.strip_suffix(".app").filter(|id| is_game(id)) else { continue };
        let name = name_of(afc, &format!("{GAMES}/{app}/Info.plist")).await;
        games.push(json!({ "id": id, "name": name, "files": files_in(afc, &documents(id)).await }));
    }
    games
}

/// What the game calls itself, for one the launcher's own list doesn't have.
async fn name_of(afc: &mut AfcClient, info: &str) -> Option<String> {
    let mut file = afc.open(info, AfcFopenMode::RdOnly).await.ok()?;
    let bytes = file.read_entire().await;
    let _ = file.close().await;
    let info = plist::Value::from_reader(std::io::Cursor::new(bytes.ok()?)).ok()?;
    let text = |k: &str| Some(info.as_dictionary()?.get(k)?.as_string()?.to_string());
    text("CFBundleDisplayName").or_else(|| text("CFBundleName"))
}

async fn files_in(afc: &mut AfcClient, folder: &str) -> Vec<Value> {
    let mut files = Vec::new();
    for name in afc.list_dir(folder).await.unwrap_or_default() {
        let path = format!("{folder}/{name}");
        if name == PART {
            let _ = afc.remove(path).await;
            continue;
        }
        if name.starts_with('.') {
            continue;
        }
        let about = afc.get_file_info_raw(path).await.unwrap_or_default();
        let size: u64 = about.get("st_size").and_then(|s| s.parse().ok()).unwrap_or(0);
        let folder = about.get("st_ifmt").is_some_and(|kind| kind == "S_IFDIR");
        files.push(json!({ "name": name, "size": size, "folder": folder }));
    }
    files
}

/// A game's id is a folder's name on the iPhone: the same letters the app there takes (RLGames.m).
fn is_game(id: &str) -> bool {
    let plain = id.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    plain && !id.is_empty() && id.len() <= 120 && !id.starts_with('.')
}

/// A file on its way: where it is here, and its name in the game's folder.
#[derive(Debug, PartialEq)]
struct Item {
    from: PathBuf,
    name: String,
    size: u64,
}

/// Every file in what the player picked: a file goes in under its own name, a folder with
/// everything in it under the folder's.
fn items(picked: &[PathBuf]) -> std::io::Result<Vec<Item>> {
    let name_of = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut left: Vec<(PathBuf, String)> = picked.iter().map(|p| (p.clone(), name_of(p))).collect();
    let mut found = Vec::new();
    while let Some((from, name)) = left.pop() {
        let about = std::fs::metadata(&from)?;
        if !about.is_dir() {
            found.push(Item { from, name, size: about.len() });
            continue;
        }
        for inside in std::fs::read_dir(&from)? {
            let path = inside?.path();
            // Not the computer's own (.DS_Store), and no link to a folder: one can lead back up.
            let hidden = name_of(&path).starts_with('.');
            let loops = path.is_symlink() && path.is_dir();
            if !hidden && !loops {
                let inner = format!("{name}/{}", name_of(&path));
                left.push((path, inner));
            }
        }
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(found)
}

fn stopped(word: &'static str, why: impl std::fmt::Display) -> Stopped {
    Stopped { word, detail: why.to_string() }
}

/// What the iPhone said, as why a send stopped.
fn refused(why: IdeviceError) -> Stopped {
    let detail = why.to_string();
    Stopped { word: crate::setup::word_for(&detail).unwrap_or("send"), detail }
}

pub async fn send(order: &Value) -> Result<Value, Stopped> {
    let game = order["game"].as_str().filter(|id| is_game(id)).ok_or_else(|| stopped("send", "no game"))?;
    let picked: Vec<PathBuf> = order["files"].as_array().into_iter().flatten().filter_map(|f| f.as_str()).map(PathBuf::from).collect();
    let files = items(&picked).map_err(|e| stopped("read", e))?;
    if files.is_empty() {
        return Err(stopped("read", "nothing to send"));
    }
    let provider = phone::provider(order["phone"].as_str().unwrap_or("")).await.ok_or_else(|| stopped("no-phone", ""))?;
    let mut afc = open(&provider).await.map_err(refused)?.ok_or_else(|| stopped("no-app", ""))?;
    let mut last = None;
    let told = |pct: u64| {
        if last.replace(pct) != Some(pct) {
            say(json!({ "sending": game, "pct": pct }));
        }
    };
    put(&mut afc, game, &files, told).await?;
    Ok(json!({ "game": game, "files": files_in(&mut afc, &documents(game)).await }))
}

async fn put(afc: &mut AfcClient, game: &str, files: &[Item], mut told: impl FnMut(u64)) -> Result<(), Stopped> {
    let total: u64 = files.iter().map(|f| f.size).sum();
    let free = afc.get_device_info_raw().await.ok().and_then(|about| about.get("FSFreeBytes")?.parse::<u64>().ok());
    if free.is_some_and(|free| free < total) {
        return Err(stopped("space", format!("{total} bytes to send")));
    }
    let to = documents(game);
    make_folder(afc, &to).await;
    let mut done = 0;
    told(0);
    for file in files {
        let part = format!("{to}/{PART}");
        let wrote = |n: u64| {
            done += n;
            told((done * 100).checked_div(total).unwrap_or(100).min(100));
        };
        if let Err(why) = write(afc, &file.from, &part, wrote).await {
            let _ = afc.remove(part).await;
            return Err(why);
        }
        let place = format!("{to}/{}", file.name);
        if let Some((folder, _)) = place.rsplit_once('/') {
            make_folder(afc, folder).await;
        }
        // The one that was there goes: nothing is renamed over a file.
        let _ = afc.remove(place.clone()).await;
        afc.rename(part, place).await.map_err(refused)?;
    }
    Ok(())
}

async fn write(afc: &mut AfcClient, from: &Path, to: &str, mut wrote: impl FnMut(u64)) -> Result<(), Stopped> {
    let mut from = tokio::fs::File::open(from).await.map_err(|e| stopped("read", e))?;
    let mut out = afc.open(to, AfcFopenMode::WrOnly).await.map_err(refused)?;
    let mut piece = vec![0; CHUNK];
    loop {
        let n = from.read(&mut piece).await.map_err(|e| stopped("read", e))?;
        if n == 0 {
            break;
        }
        out.write_entire(&piece[..n]).await.map_err(refused)?;
        wrote(n as u64);
    }
    out.close().await.map_err(refused)
}

/// A folder and the ones it's in. One that's there already is an answer like any other: what can't
/// be made shows when a file is written into it.
async fn make_folder(afc: &mut AfcClient, path: &str) {
    for (at, _) in path.match_indices('/').skip(1) {
        let _ = afc.mk_dir(&path[..at]).await;
    }
    let _ = afc.mk_dir(path).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stand_in::{Phone, DOCUMENTS};
    use std::fs;

    /// A folder of the test's own on this computer.
    fn here(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-iphone-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_launcher_is_known_whoever_signed_it() {
        assert!(is_launcher("com.recomplauncher.app"));
        assert!(is_launcher("com.recomplauncher.app.ABCDE12345"));
        assert!(!is_launcher("com.recomplauncher.apple"));
        assert!(!is_launcher("com.recomplauncher.app.tests"));
        assert!(!is_launcher("com.example.game"));
    }

    #[test]
    fn a_games_id_never_leads_out_of_its_folder() {
        assert!(is_game("sm64-coop.dx_2"));
        for bad in ["", ".", "..", "a/b", "../a", "a b"] {
            assert!(!is_game(bad), "{bad}");
        }
    }

    #[test]
    fn a_folder_goes_with_everything_in_it_and_nothing_hidden() {
        let dir = here("folder");
        fs::create_dir_all(dir.join("Game/Data")).unwrap();
        fs::write(dir.join("Game/Data/a.bin"), "abc").unwrap();
        fs::write(dir.join("Game/main.dol"), "x").unwrap();
        fs::write(dir.join("Game/.DS_Store"), "x").unwrap();
        fs::write(dir.join("rom.z64"), "12345").unwrap();
        let found = items(&[dir.join("Game"), dir.join("rom.z64")]).unwrap();
        let told: Vec<(&str, u64)> = found.iter().map(|i| (i.name.as_str(), i.size)).collect();
        assert_eq!(told, [("Game/Data/a.bin", 3), ("Game/main.dol", 1), ("rom.z64", 5)]);
    }

    #[tokio::test]
    async fn a_file_lands_whole_in_the_games_own_documents() {
        let dir = here("whole");
        // More than one piece, so it's written in several.
        let rom: Vec<u8> = (0..CHUNK * 2 + 77).map(|i| (i % 251) as u8).collect();
        fs::write(dir.join("rom.z64"), &rom).unwrap();
        let phone = Phone::new("whole", 1 << 30);
        let mut pcts = Vec::new();
        put(&mut phone.files(), "zelda", &items(&[dir.join("rom.z64")]).unwrap(), |p| pcts.push(p)).await.unwrap();
        assert!(phone.read("Data/Application/zelda/Documents/rom.z64").unwrap() == rom);
        assert_eq!(phone.names("Data/Application/zelda/Documents"), ["rom.z64"]);
        assert_eq!((pcts.first(), pcts.last()), (Some(&0), Some(&100)));
        assert!(pcts.is_sorted());
    }

    #[tokio::test]
    async fn a_file_sent_again_takes_the_old_ones_place() {
        let dir = here("again");
        fs::write(dir.join("rom.z64"), "new").unwrap();
        let phone = Phone::new("again", 1 << 30);
        phone.write("Data/Application/zelda/Documents/rom.z64", "an older one");
        phone.write("Data/Application/zelda/Documents/save.sav", "mine");
        put(&mut phone.files(), "zelda", &items(&[dir.join("rom.z64")]).unwrap(), |_| {}).await.unwrap();
        assert_eq!(phone.read("Data/Application/zelda/Documents/rom.z64").unwrap(), b"new");
        assert_eq!(phone.read("Data/Application/zelda/Documents/save.sav").unwrap(), b"mine");
    }

    #[tokio::test]
    async fn a_folder_keeps_its_shape() {
        let dir = here("shape");
        fs::create_dir_all(dir.join("Game/Data")).unwrap();
        fs::write(dir.join("Game/Data/a.bin"), "abc").unwrap();
        let phone = Phone::new("shape", 1 << 30);
        put(&mut phone.files(), "zelda", &items(&[dir.join("Game")]).unwrap(), |_| {}).await.unwrap();
        assert_eq!(phone.read("Data/Application/zelda/Documents/Game/Data/a.bin").unwrap(), b"abc");
    }

    #[tokio::test]
    async fn a_full_iphone_says_so_before_anything_is_written() {
        let dir = here("full");
        fs::write(dir.join("rom.z64"), "12345").unwrap();
        let phone = Phone::new("full", 4);
        let why = put(&mut phone.files(), "zelda", &items(&[dir.join("rom.z64")]).unwrap(), |_| {}).await.unwrap_err();
        assert_eq!(why.word, "space");
        assert!(phone.names("").is_empty());
    }

    #[tokio::test]
    async fn the_games_are_listed_with_their_files() {
        let phone = Phone::new("list", 1 << 30);
        phone.write("Applications/zelda.app/Info.plist", "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleDisplayName</key><string>Zelda</string></dict></plist>");
        phone.write("Applications/notes.txt", "not a game");
        phone.write("Data/Application/zelda/Documents/rom.z64", "12345");
        phone.write("Data/Application/zelda/Documents/.hidden", "x");
        phone.write(&format!("Data/Application/zelda/Documents/{PART}"), "half of one");
        let games = games_in(&mut phone.files()).await;
        assert_eq!(json!(games), json!([{ "id": "zelda", "name": "Zelda", "files": [{ "name": "rom.z64", "size": 5, "folder": false }] }]));
        assert!(!phone.names("Data/Application/zelda/Documents").contains(&PART.to_string()), "what a cut send left is gone");
        assert!(DOCUMENTS.starts_with("/Documents"));
    }

    #[tokio::test]
    async fn an_iphone_with_no_games_yet_has_an_empty_list() {
        let phone = Phone::new("none", 1 << 30);
        assert!(games_in(&mut phone.files()).await.is_empty());
    }
}
