//! A game's desktop shortcut, and adding it to Steam as a non-Steam game with its art.
//!
//! Both start RecompLauncher with `--play <id>`, so play time, backups and the quick menu still work.
//! Steam keeps non-Steam games in a binary file (userdata/<user>/config/shortcuts.vdf) that it only
//! reads when it starts, so it has to be closed while the launcher adds to it.

use crate::Error;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn launcher_exe() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| PathBuf::from("recomplauncher"))
}

fn safe_name(s: &str) -> String {
    let s: String = s.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { ' ' } else { c }).collect();
    s.trim().trim_end_matches('.').to_string()
}

// ---------- desktop ----------

/// A shortcut file the launcher made, and whether it's in the app menu (the Start menu on
/// Windows) rather than on the desktop. The Library keeps them, so uninstalling takes away these
/// and never a shortcut someone else made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Made {
    pub file: PathBuf,
    #[serde(default)]
    pub menu: bool,
    /// The program it starts: the game's own, or the launcher. Read back before the file is
    /// deleted, so one the player or another program put at the same place since is left alone.
    #[serde(default)]
    pub target: PathBuf,
    /// It starts the game's program straight away, not through the launcher: it still works
    /// while the game's files are there, even once the game has left the Library.
    #[serde(default)]
    pub direct: bool,
    /// The game it starts through the launcher (its `--play`): the launcher's shortcuts all have
    /// the same program. None: a direct one, or one recorded before this was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game: Option<String>,
}

/// A shortcut on the desktop that plays the game. `icon` is the game's program, for its icon.
/// With `direct`, the shortcut starts that program itself (with those arguments), the way a front
/// end like RetroBat or Playnite expects; without it, it goes through the launcher (`--play`).
/// `menu`: in the app menu only (the Start menu on Windows), not on the desktop. `menu_too`: one
/// on the desktop goes in the app menu as well on Linux (the Add to Desktop button); moving
/// shortcuts makes each place on its own, so one the player took away isn't made again.
/// -> every file it made, the one to show the player first.
pub fn desktop_shortcut(id: &str, name: &str, icon: Option<&Path>, direct: Option<(&Path, &[String])>, menu: bool, menu_too: bool) -> Result<Vec<Made>, Error> {
    let desk = if menu && cfg!(windows) {
        dirs::data_dir().map(|d| d.join(r"Microsoft\Windows\Start Menu\Programs")).ok_or_else(|| Error::Msg("Couldn't find your Start menu folder.".into()))?
    } else {
        dirs::desktop_dir().or_else(|| dirs::home_dir().map(|h| h.join("Desktop"))).ok_or_else(|| Error::Msg("Couldn't find your desktop folder.".into()))?
    };
    // On Linux an AppImage runs from a folder that's gone once it closes: the shortcut starts the AppImage.
    let (launcher, pre) = start_command();
    let (target, args): (PathBuf, String) = match direct {
        Some((exe, a)) => (exe.to_path_buf(), a.iter().map(|x| quote_arg(x)).collect::<Vec<_>>().join(" ")),
        None => (launcher.clone(), with_start_args(&pre, &format!("--play {id}"))),
    };
    let game = direct.is_none().then(|| id.to_string());
    #[cfg(windows)]
    {
        let _ = std::fs::create_dir_all(&desk);
        let lnk = desk.join(format!("{}.lnk", safe_name(name)));
        let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
        let description = if direct.is_some() { format!("Play {name}") } else { format!("Play {name} with RecompLauncher") };
        crate::win::make_shortcut(crate::win::Shortcut { file: lnk.clone(), target: target.clone(), args, dir, icon: icon.map(Path::to_path_buf), description })
            .map_err(|e| Error::Msg(format!("Windows couldn't make the shortcut: {e}")))?;
        Ok(vec![lnk_made(lnk, menu, target, game)])
    }
    #[cfg(not(windows))]
    {
        let file_name = format!("{}.desktop", safe_name(name).replace(' ', "-"));
        let file = desk.join(&file_name);
        let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
        // A program isn't an icon on Linux: only a picture is used, else the usual games icon.
        let icon = icon
            .filter(|i| matches!(i.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref(), Some("png" | "svg" | "xpm" | "ico")))
            .map(|i| i.display().to_string())
            .unwrap_or_else(|| "applications-games".into());
        let body = format!(
            "[Desktop Entry]\nType=Application\nName={name}\n{} {}\nPath={}\nIcon={icon}\nCategories=Game;\nTerminal=false\n",
            exec_start(&target),
            args,
            dir.display(),
        );
        // The desktop file first: one that can't be written leaves no menu entry behind that
        // nothing keeps a record of.
        if !menu {
            fs::create_dir_all(&desk)?;
            fs::write(&file, &body)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&file, fs::Permissions::from_mode(0o755))?;
            }
        }
        // In the applications menu (where launchers and Steam's Add a Game look), and on the desktop
        // unless it's for the menu only.
        // As a Flatpak, data_dir() is the sandbox's own: the PC's menu reads the real one.
        let apps = if crate::flatpak::sandboxed() { dirs::home_dir().map(|h| h.join(".local/share")) } else { dirs::data_dir() }.map(|d| d.join("applications"));
        let mut in_menu = None;
        let apps = apps.filter(|_| menu || menu_too);
        if let Some(apps) = &apps {
            let entry = apps.join(&file_name);
            if fs::create_dir_all(apps).is_ok() && fs::write(&entry, &body).is_ok() {
                in_menu = Some(Made { file: entry, menu: true, target: target.clone(), direct: direct.is_some(), game: game.clone() });
            }
        }
        if menu {
            return in_menu.map(|m| vec![m]).ok_or_else(|| Error::Msg("Couldn't add it to your app menu.".into()));
        }
        let on_desktop = Made { file, menu: false, target, direct: direct.is_some(), game };
        Ok([Some(on_desktop), in_menu].into_iter().flatten().collect())
    }
}

/// Takes away shortcuts the launcher made. Only those: one it finds that it didn't make (a game's
/// own installer makes some too) is never touched, nor one on a drive that isn't there right now
/// being mistaken for a broken one. A file at a recorded place that no longer starts what the
/// launcher put in it was written over by someone else since, so it stays too. `files_stay`: the
/// game's files are still there, so a shortcut straight to its program still works and stays.
/// -> how many went.
pub fn remove_made(made: &[Made], files_stay: bool) -> usize {
    let mut gone = 0;
    for m in made {
        if files_stay && m.direct {
            continue;
        }
        if !still_ours(m) {
            continue;
        }
        if fs::remove_file(&m.file).is_ok() {
            gone += 1;
        }
    }
    gone
}

/// Moves the launcher's shortcuts for one version of a game to another, in the same places:
/// `make(menu)` makes the other version's shortcut on the desktop (false) or in the app menu
/// (true). Only shortcuts the launcher made and that still start what it put in them count: one
/// the player deleted isn't made again, and one written over by someone else is left alone. The
/// new ones are made, and found on disk, before any old one goes, so a failure leaves the player
/// the shortcuts they had: an old one a new one was written over (the same name) is put back as
/// it was, and the new ones go. Once all are made, an old one a new one was written over stays as
/// the new one. `to`: the version they move to. A move cut short before it was recorded left its
/// shortcut at an old one's place: that one is made again, so it gets its record.
pub fn move_made(old: &[Made], to: &str, mut make: impl FnMut(bool) -> Result<Vec<Made>, Error>) -> Result<Moved, Error> {
    let old: Vec<&Made> = old.iter().filter(|m| still_ours(m) || already_moved(m, to)).collect();
    let mut places: Vec<bool> = old.iter().map(|m| m.menu).collect();
    places.sort();
    places.dedup();
    let before: Vec<(PathBuf, Vec<u8>)> = old.iter().filter_map(|m| Some((m.file.clone(), fs::read(&m.file).ok()?))).collect();
    let mut new: Vec<Made> = vec![];
    let made = make_each(&places, &mut make, &mut new);
    let missing = new.iter().any(|m| !m.file.is_file());
    let made = made.and_then(|()| if missing { Err(Error::Msg(NOT_MADE.into())) } else { Ok(()) });
    if let Err(e) = made {
        undo_made(&new, &before);
        return Err(e);
    }
    let gone: Vec<&Made> = old.into_iter().filter(|m| !new.iter().any(|n| same_file(&n.file, &m.file))).collect();
    // One that's still there (a file another program holds open) stays recorded under the old
    // version, so uninstalling it tries again.
    let left = gone.into_iter().filter(|m| fs::remove_file(&m.file).is_err()).cloned().collect();
    Ok(Moved { new, left })
}

const NOT_MADE: &str = "The new shortcuts didn't show up, so the old ones stay.";

/// What move_made did: the new version's shortcuts, and the old version's it couldn't delete.
pub struct Moved {
    pub new: Vec<Made>,
    pub left: Vec<Made>,
}

/// Makes the shortcuts in each place, each file once, adding them to `new` as they're made, so a
/// failure part way still knows the ones already made.
fn make_each(places: &[bool], make: &mut impl FnMut(bool) -> Result<Vec<Made>, Error>, new: &mut Vec<Made>) -> Result<(), Error> {
    for &menu in places {
        for m in make(menu)? {
            if !new.iter().any(|n| same_file(&n.file, &m.file)) {
                new.push(m);
            }
        }
    }
    Ok(())
}

/// Moving shortcuts failed: the new ones go, and the old ones they were written over are put
/// back as they were (`before`), so the old version's shortcuts start it again.
fn undo_made(new: &[Made], before: &[(PathBuf, Vec<u8>)]) {
    for m in new {
        if !before.iter().any(|(file, _)| same_file(file, &m.file)) {
            let _ = fs::remove_file(&m.file);
        }
    }
    for (file, bytes) in before {
        if fs::read(file).ok().as_ref() != Some(bytes) {
            let _ = fs::write(file, bytes);
        }
    }
}

/// The shortcut at `m.file` still starts what the launcher put in it: the program, and through the
/// launcher the same game. Two versions of a game can share a file name, and both start the launcher.
fn still_ours(m: &Made) -> bool {
    let Some(args) = args_of(m) else { return false };
    m.game.is_none() || played_game(&args) == m.game.as_deref()
}

/// The shortcut at `m.file` goes through the launcher to `to` already.
fn already_moved(m: &Made, to: &str) -> bool {
    args_of(m).is_some_and(|args| played_game(&args) == Some(to))
}

/// The arguments the shortcut at `m.file` starts `m.target` with. None: it starts something else.
#[cfg(windows)]
fn args_of(m: &Made) -> Option<String> {
    let (target, args) = crate::win::shortcut_start(&m.file)?;
    crate::library::same_path(&target, &m.target).then_some(args)
}

#[cfg(not(windows))]
fn args_of(m: &Made) -> Option<String> {
    let body = fs::read_to_string(&m.file).ok()?;
    let exec = exec_start(&m.target);
    // Only the main group's command: an action group ([Desktop Action ...]) can keep the old
    // one after the entry itself was changed to start something else.
    let mut main_group = body.lines().skip_while(|l| l.trim() != "[Desktop Entry]").skip(1).take_while(|l| !l.starts_with('['));
    main_group.find_map(|l| l.strip_prefix(&exec)).map(str::to_string)
}

/// The game a shortcut's arguments ask the launcher for.
fn played_game(args: &str) -> Option<&str> {
    args.split_whitespace().skip_while(|a| *a != "--play").nth(1)
}

/// What's kept of a .lnk the launcher just made. Its target as Windows wrote it in, read back:
/// a path with a short 8.3 name in it (C:\Users\RUNNER~1) is written long, and reading it back
/// at uninstall has to match.
#[cfg(windows)]
fn lnk_made(file: PathBuf, menu: bool, target: PathBuf, game: Option<String>) -> Made {
    let target = crate::win::shortcut_target(&file).unwrap_or(target);
    Made { file, menu, target, direct: game.is_none(), game }
}

/// The same shortcut file: on Windows, `Game.lnk` and `game.lnk` are one file.
pub fn same_file(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        return crate::library::same_path(a, b);
    }
    a == b
}

/// How a desktop entry's command line starts when it runs `target`.
#[cfg(not(windows))]
fn exec_start(target: &Path) -> String {
    format!("Exec=\"{}\"", target.display())
}

/// One argument as it goes on a shortcut's command line: in quotes when it has spaces.
fn quote_arg(a: &str) -> String {
    if a.is_empty() || a.contains([' ', '\t']) {
        format!("\"{}\"", a.replace('"', "\\\""))
    } else {
        a.to_string()
    }
}

// ---------- Steam's binary VDF ----------

#[derive(Debug, Clone, PartialEq)]
pub enum Node {
    Map(Vec<(String, Node)>),
    Str(String),
    Int(i32),
    U64(u64),
}

impl Node {
    pub fn get(&self, k: &str) -> Option<&Node> {
        match self {
            Node::Map(v) => v.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, n)| n),
            _ => None,
        }
    }
    pub fn str(&self, k: &str) -> &str {
        match self.get(k) {
            Some(Node::Str(s)) => s,
            _ => "",
        }
    }
}

fn read_cstr(b: &[u8], i: &mut usize) -> Option<String> {
    let start = *i;
    while *i < b.len() && b[*i] != 0 {
        *i += 1;
    }
    let s = String::from_utf8_lossy(b.get(start..*i)?).into_owned();
    *i += 1;
    Some(s)
}

fn read_map(b: &[u8], i: &mut usize) -> Option<Vec<(String, Node)>> {
    let mut out = vec![];
    loop {
        let t = *b.get(*i)?;
        *i += 1;
        if t == 0x08 {
            return Some(out);
        }
        let key = read_cstr(b, i)?;
        let val = match t {
            0x00 => Node::Map(read_map(b, i)?),
            0x01 => Node::Str(read_cstr(b, i)?),
            0x02 => {
                let v = i32::from_le_bytes(b.get(*i..*i + 4)?.try_into().ok()?);
                *i += 4;
                Node::Int(v)
            }
            0x07 => {
                let v = u64::from_le_bytes(b.get(*i..*i + 8)?.try_into().ok()?);
                *i += 8;
                Node::U64(v)
            }
            _ => return None,
        };
        out.push((key, val));
    }
}

/// The whole file: one map ("shortcuts") at the top.
pub fn parse_vdf(b: &[u8]) -> Option<Vec<(String, Node)>> {
    let mut i = 0;
    let mut out = vec![];
    while i < b.len() {
        let t = b[i];
        i += 1;
        if t == 0x08 {
            break;
        }
        if t != 0x00 {
            return None;
        }
        let key = read_cstr(b, &mut i)?;
        out.push((key, Node::Map(read_map(b, &mut i)?)));
    }
    Some(out)
}

fn write_map(out: &mut Vec<u8>, m: &[(String, Node)]) {
    for (k, v) in m {
        let put_key = |out: &mut Vec<u8>, t: u8| {
            out.push(t);
            out.extend_from_slice(k.as_bytes());
            out.push(0);
        };
        match v {
            Node::Map(c) => {
                put_key(out, 0x00);
                write_map(out, c);
            }
            Node::Str(s) => {
                put_key(out, 0x01);
                out.extend_from_slice(s.as_bytes());
                out.push(0);
            }
            Node::Int(n) => {
                put_key(out, 0x02);
                out.extend_from_slice(&n.to_le_bytes());
            }
            Node::U64(n) => {
                put_key(out, 0x07);
                out.extend_from_slice(&n.to_le_bytes());
            }
        }
    }
    out.push(0x08);
}

pub fn write_vdf(top: &[(String, Node)]) -> Vec<u8> {
    let mut out = vec![];
    write_map(&mut out, top);
    out
}

/// The id Steam gives a non-Steam game, the same way Steam ROM Manager works it out: its art files
/// are named after it.
pub fn steam_app_id(exe: &str, name: &str) -> u32 {
    crc32fast::hash(format!("{exe}{name}").as_bytes()) | 0x8000_0000
}

/// Add (or update) one game in a shortcuts.vdf's content. Returns the new content and the app id.
pub fn add_shortcut(old: Option<&[u8]>, name: &str, exe: &str, start_dir: &str, launch: &str, icon: &str) -> (Vec<u8>, u32) {
    let mut top = old.and_then(parse_vdf).unwrap_or_default();
    if !top.iter().any(|(k, _)| k.eq_ignore_ascii_case("shortcuts")) {
        top = vec![("shortcuts".into(), Node::Map(vec![]))];
    }
    let quoted = format!("\"{exe}\"");
    let id = steam_app_id(&quoted, name);
    let entry = Node::Map(vec![
        ("appid".into(), Node::Int(id as i32)),
        ("AppName".into(), Node::Str(name.into())),
        ("Exe".into(), Node::Str(quoted.clone())),
        ("StartDir".into(), Node::Str(format!("\"{start_dir}\""))),
        ("icon".into(), Node::Str(icon.into())),
        ("ShortcutPath".into(), Node::Str(String::new())),
        ("LaunchOptions".into(), Node::Str(launch.into())),
        ("IsHidden".into(), Node::Int(0)),
        ("AllowDesktopConfig".into(), Node::Int(1)),
        ("AllowOverlay".into(), Node::Int(1)),
        ("OpenVR".into(), Node::Int(0)),
        ("Devkit".into(), Node::Int(0)),
        ("DevkitGameID".into(), Node::Str(String::new())),
        ("DevkitOverrideAppID".into(), Node::Int(0)),
        ("LastPlayTime".into(), Node::Int(0)),
        ("FlatpakAppID".into(), Node::Str(String::new())),
        ("tags".into(), Node::Map(vec![("0".into(), Node::Str("RecompLauncher".into()))])),
    ]);
    for (k, v) in top.iter_mut() {
        if !k.eq_ignore_ascii_case("shortcuts") {
            continue;
        }
        if let Node::Map(list) = v {
            // Already there (same program and options): replace it so the name and art stay right.
            // Or the same game added the older way (the launcher with --play, before its launch
            // script on Linux): replaced too, so it isn't there twice.
            let same_game = |e: &Node| e.str("AppName") == name && e.str("LaunchOptions").contains("--play ") && launch.is_empty();
            if let Some(slot) = list.iter_mut().find(|(_, e)| (e.str("Exe") == quoted && e.str("LaunchOptions") == launch) || same_game(e)) {
                slot.1 = entry;
            } else {
                let next = list.iter().filter_map(|(k, _)| k.parse::<usize>().ok()).max().map(|n| n + 1).unwrap_or(0);
                list.push((next.to_string(), entry));
            }
        }
        break;
    }
    (write_vdf(&top), id)
}

// ---------- finding and restarting Steam ----------

pub fn steam_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(p) = crate::win::reg_str(crate::win::HKCU, r"Software\Valve\Steam", "SteamPath") {
            let p = PathBuf::from(p.trim().replace('/', "\\"));
            if p.join("userdata").is_dir() {
                return Some(p);
            }
        }
        let p = PathBuf::from(r"C:\Program Files (x86)\Steam");
        return p.join("userdata").is_dir().then_some(p);
    }
    #[cfg(not(windows))]
    {
        let home = dirs::home_dir()?;
        [".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/data/Steam"].iter().map(|p| home.join(p)).find(|p| p.join("userdata").is_dir())
    }
}

/// The Steam accounts that have signed in on this PC (folders under userdata).
pub fn steam_users(steam: &Path) -> Vec<PathBuf> {
    fs::read_dir(steam.join("userdata"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && p.file_name().and_then(|n| n.to_str()).map(|n| n.chars().all(|c| c.is_ascii_digit()) && n != "0").unwrap_or(false))
        .collect()
}

#[cfg(test)]
thread_local! {
    /// Tests say themselves whether Steam is open: it may really be, on the PC they run on.
    pub static STEAM_OPEN: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
    /// The AppImage a test's launcher runs from. None: it isn't one.
    pub static TEST_APPIMAGE: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
    /// How often a test's open Steam was asked to add a game. The PC's own Steam never is.
    pub static STEAM_ASKED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

pub fn steam_running() -> bool {
    #[cfg(test)]
    if let Some(open) = STEAM_OPEN.with(|c| c.get()) {
        return open;
    }
    #[cfg(windows)]
    {
        crate::win::is_running("steam.exe")
    }
    #[cfg(not(windows))]
    {
        // Steam's own process (named "steam", or its ubuntu12_32/steam program, as SteamOS starts
        // it), or its pid file pointing at a process that's still there. Any of them still open
        // means Steam can still write its shortcuts back over the new one on the way out.
        // The sandbox sees none of the PC's processes. Steam keeps its command pipe open to read
        // from while it runs, so a write end opens only then (no reader: "no such device").
        #[cfg(target_os = "linux")]
        if crate::flatpak::sandboxed() {
            let home = dirs::home_dir().unwrap_or_default();
            return steam_pipes(&home).iter().any(|p| pipe_has_reader(p));
        }
        let pid_live = dirs::home_dir()
            .and_then(|h| fs::read_to_string(h.join(".steam/steam.pid")).ok())
            .and_then(|p| p.trim().parse::<u32>().ok())
            .map(|p| fs::read_to_string(format!("/proc/{p}/cmdline")).map(|c| steam_process("", &c)).unwrap_or(false))
            .unwrap_or(false);
        pid_live
            || fs::read_dir("/proc").into_iter().flatten().flatten().any(|e| {
                let name = e.file_name();
                let Some(n) = name.to_str().filter(|n| n.bytes().all(|b| b.is_ascii_digit())) else { return false };
                let comm = fs::read_to_string(format!("/proc/{n}/comm")).unwrap_or_default();
                let cmd = fs::read_to_string(format!("/proc/{n}/cmdline")).unwrap_or_default();
                steam_process(comm.trim(), &cmd)
            })
    }
}

/// A named pipe somebody is reading from. Opened for writing without waiting, which a pipe nobody
/// reads refuses (ENXIO) and nothing is written.
#[cfg(target_os = "linux")]
fn pipe_has_reader(pipe: &Path) -> bool {
    use std::os::unix::fs::OpenOptionsExt;
    // Linux's O_NONBLOCK (the same on x86_64 and aarch64).
    const O_NONBLOCK: i32 = 0o4000;
    // Anything but a reader being there (no pipe, no reader, no access) counts as Steam not running.
    fs::OpenOptions::new().write(true).custom_flags(O_NONBLOCK).open(pipe).is_ok()
}

/// Steam's command pipe: the PC's own Steam, and Steam from Flathub (its home is its ~/.var/app folder).
#[cfg(any(target_os = "linux", test))]
fn steam_pipes(home: &Path) -> [PathBuf; 2] {
    [home.join(".steam/steam.pipe"), home.join(".var/app/com.valvesoftware.Steam/.steam/steam.pipe")]
}

/// Is this process Steam itself (its comm name and command line)? Not the launcher's own children,
/// helpers or the steam-runtime that games run in.
#[cfg(not(windows))]
fn steam_process(comm: &str, cmdline: &str) -> bool {
    let prog = cmdline.split('\0').next().unwrap_or("");
    comm == "steam" || prog.ends_with("ubuntu12_32/steam") || prog.ends_with("/steam/steam") && !prog.contains("steam-runtime")
}

#[cfg(windows)]
fn steam_exe(steam: &Path) -> PathBuf {
    steam.join("steam.exe")
}

/// Steam can't be closed and opened again from here: the launcher was started by Steam (closing
/// Steam would take the launcher's window down with it), or it's a Steam Deck's Gaming Mode
/// (Steam is the whole screen there and starts again at once). What to do instead, then.
pub fn cant_restart_steam() -> Option<&'static str> {
    #[cfg(target_os = "linux")]
    {
        if crate::sysenv::gaming_mode() {
            return Some("Steam can't restart in Gaming Mode. Switch to Desktop Mode, open RecompLauncher from the desktop, then try again.");
        }
        if started_by_steam(&|k| std::env::var(k).ok(), steam_above) {
            return Some("RecompLauncher was opened from Steam, so closing Steam would close it too. Open RecompLauncher from your desktop or app menu instead, then try again.");
        }
        None
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

/// What to do about Steam before its list of games is written.
#[derive(Debug, PartialEq)]
pub enum SteamNow {
    Closed,
    /// It's open: the player is asked first.
    Ask,
    /// It's open, and the player said it may be closed and opened again.
    Restart,
}

/// An error when Steam is open and can't be restarted from here: said before the player is asked
/// about a restart that then couldn't happen. `restart`: the player said yes.
pub fn steam_now(restart: bool) -> Result<SteamNow, Error> {
    steam_step(steam_running(), cant_restart_steam(), restart)
}

fn steam_step(open: bool, cant: Option<&str>, restart: bool) -> Result<SteamNow, Error> {
    if !open {
        return Ok(SteamNow::Closed);
    }
    if let Some(why) = cant {
        return Err(Error::Msg(why.into()));
    }
    Ok(if restart { SteamNow::Restart } else { SteamNow::Ask })
}

/// Is this launcher a program Steam started (its process, or one above it, is Steam's)?
#[cfg(target_os = "linux")]
fn started_by_steam(get: &dyn Fn(&str) -> Option<String>, above: fn() -> bool) -> bool {
    crate::sysenv::from_steam(get) || above()
}

/// Is one of the processes above this one Steam's?
#[cfg(target_os = "linux")]
fn steam_above() -> bool {
    let mut pid = std::process::id();
    for _ in 0..30 {
        let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else { break };
        // pid (comm) state ppid ...: the name can hold spaces, so after the last ')'.
        let Some(after) = stat.rfind(')').map(|i| &stat[i + 1..]) else { break };
        let Some(ppid) = after.split_whitespace().nth(1).and_then(|p| p.parse::<u32>().ok()) else { break };
        if ppid <= 1 {
            break;
        }
        let comm = std::fs::read_to_string(format!("/proc/{ppid}/comm")).unwrap_or_default();
        let comm = comm.trim();
        if comm == "steam" || comm == "reaper" || comm == "steamwebhelper" || comm.starts_with("steam-runtime") || comm == "pressure-vessel" {
            return true;
        }
        pid = ppid;
    }
    false
}

/// Ask Steam to close, and wait (up to 30 s) until it has.
/// On Linux, how to talk to Steam itself: its own command (the Steam Deck, most installs), the
/// Flatpak, or failing both its steam:// link. The link alone can land in another program (a
/// software center) on some desktops, and then Steam never closes.
#[cfg(not(windows))]
fn steam_cmd(steam: &Path, args: &[&str], link: &str, scoped: bool) -> std::process::Command {
    let flatpak = steam.to_string_lossy().contains("/.var/app/com.valvesoftware.Steam");
    let on_path = |name: &str| std::env::var_os("PATH").map(|p| std::env::split_paths(&p).any(|d| d.join(name).is_file())).unwrap_or(false);
    let mut c = if flatpak && on_path("flatpak") {
        let mut c = std::process::Command::new("flatpak");
        c.args(["run", "com.valvesoftware.Steam"]).args(args);
        c
    } else if scoped && on_path("steam") && on_path("systemd-run") && user_systemd() {
        // Steam started as our child would stay in the launcher's systemd scope, and desktop
        // portals name an app after its scope: Steam's own screen-capture request (Remote Play,
        // recording) then asked players to share their screen "with RecompLauncher". Its own
        // app-steam scope, as the desktop's menu would give it, names Steam instead.
        let mut c = std::process::Command::new("systemd-run");
        c.args(["--user", "--scope", "--quiet", "--collect"]).arg(format!("--unit={}", steam_scope_name())).arg("steam").args(args);
        c
    } else if on_path("steam") {
        let mut c = std::process::Command::new("steam");
        c.args(args);
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(link);
        c
    };
    crate::sysenv::clean_std(&mut c);
    // Its own process group: Steam keeps running when the launcher closes.
    use std::os::unix::process::CommandExt;
    c.process_group(0);
    c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    c
}

/// Whether this session has a systemd user manager to ask for a scope. Without one (some
/// containers, non-systemd distros) systemd-run fails and Steam would never start.
#[cfg(not(windows))]
fn user_systemd() -> bool {
    let Some(run) = std::env::var_os("XDG_RUNTIME_DIR") else { return false };
    Path::new(&run).join("systemd").join("private").exists()
}

/// A scope name in the freedesktop form (app-<app id>-<random>.scope) that portals read the app
/// id "steam" from, matching Steam's steam.desktop.
#[cfg(not(windows))]
fn steam_scope_name() -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("app-steam-{:x}{:x}.scope", std::process::id(), nanos)
}

/// Run a Steam command (steam_cmd) without waiting for it. When systemd-run can't make Steam's
/// scope it fails at once and Steam never runs, so a quick failure there runs the plain command.
#[cfg(not(windows))]
fn spawn_steam(steam: &Path, args: &[&str], link: &str) {
    let mut c = steam_cmd(steam, args, link, true);
    let scoped = c.get_program() == "systemd-run";
    let Ok(mut ch) = c.spawn() else { return };
    let steam = steam.to_path_buf();
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let link = link.to_string();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let failed = ch.wait().map(|s| !s.success()).unwrap_or(true);
        if !scoped || !failed || !failed_at_once(started.elapsed()) {
            return;
        }
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        if let Ok(mut ch) = steam_cmd(&steam, &args, &link, false).spawn() {
            let _ = ch.wait();
        }
    });
}

/// Whether a scoped Steam command that failed did so before Steam could have been running: a
/// later failure is Steam's own, and running it again would not help.
#[cfg(not(windows))]
fn failed_at_once(after: std::time::Duration) -> bool {
    after < std::time::Duration::from_secs(5)
}

pub async fn close_steam(steam: &Path) -> Result<(), Error> {
    #[cfg(test)]
    if STEAM_OPEN.get().is_some() {
        STEAM_OPEN.set(Some(false));
        return Ok(());
    }
    if !steam_running() {
        return Ok(());
    }
    #[cfg(windows)]
    let mut c = {
        let mut c = std::process::Command::new(steam_exe(steam));
        crate::sysenv::clean_std(&mut c);
        c.arg("-shutdown");
        c
    };
    #[cfg(not(windows))]
    spawn_steam(steam, &["-shutdown"], "steam://exit");
    #[cfg(windows)]
    if let Ok(mut ch) = c.spawn() {
        std::thread::spawn(move || {
            let _ = ch.wait();
        });
    }
    for _ in 0..60 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if !steam_running() {
            // Steam writes its files on the way out; give it a moment.
            tokio::time::sleep(std::time::Duration::from_millis(3000)).await;
            return Ok(());
        }
    }
    Err(Error::Msg("Steam didn't close. Close it yourself, then try again.".into()))
}

/// Starts Steam, and waits until it counts as open: whoever waits for a turn at its files looks at that
/// next (steam_sync::Busy), and in the Flatpak it takes Steam some seconds.
pub async fn start_steam(steam: &Path) {
    #[cfg(test)]
    if STEAM_OPEN.get().is_some() {
        return STEAM_OPEN.set(Some(true));
    }
    #[cfg(windows)]
    {
        let mut c = std::process::Command::new(steam_exe(steam));
        crate::sysenv::clean_std(&mut c);
        if let Ok(mut ch) = c.spawn() {
            std::thread::spawn(move || {
                let _ = ch.wait();
            });
        }
    }
    #[cfg(not(windows))]
    spawn_steam(steam, &[], "steam://open/main");
    until_steam_is_open().await;
}

/// Not for good: Steam may not start at all.
pub async fn until_steam_is_open() {
    for _ in 0..60 {
        if steam_running() {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
}

/// The AppImage a game's launch script starts, when Steam starts games through one.
/// Linux, AppImage: the AppImage runtime drops LD_PRELOAD and Vulkan's layer variables on its way
/// in, so Steam's overlay never reaches the game, and Steam Link and Remote Play find no window to
/// stream (a black screen). The shortcut runs a script instead (write_steam_script), which keeps
/// Steam's overlay aside in RL_STEAM_OVERLAY (the launcher hands it to the game) and then asks the
/// launcher to play it. None elsewhere (Windows, a Flatpak, a .deb run): the shortcut starts the
/// launcher itself.
fn steam_appimage() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(appimage) = TEST_APPIMAGE.with_borrow(|a| a.clone()) {
        return Some(appimage);
    }
    if !cfg!(target_os = "linux") || crate::flatpak::sandboxed() {
        return None;
    }
    std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_file())
}

pub fn steam_script_path(data: &Path, id: &str) -> PathBuf {
    data.join("steam-launch").join(format!("{}.sh", crate::library::folder_name(id)))
}

/// The game a launch script in the launcher's data folder plays. None for any other program.
pub fn script_game(data: &Path, exe: &str) -> Option<String> {
    let path = Path::new(exe);
    if !path.starts_with(data.join("steam-launch")) {
        return None;
    }
    let body = fs::read_to_string(path).ok()?;
    script_body_game(&body)
}

fn script_body_game(body: &str) -> Option<String> {
    let exec = body.lines().find(|l| l.starts_with("exec "))?;
    let (_, after) = exec.split_once(" --play '")?;
    let (id, _) = after.split_once('\'')?;
    (!id.is_empty()).then(|| id.to_string())
}

/// How Steam starts one game, as Add to Steam and the sync add it: the program, its launch options, and on
/// Linux the AppImage its launch script starts.
pub struct GameStart {
    pub exe: PathBuf,
    pub launch: String,
    pub appimage: Option<PathBuf>,
}

pub fn game_start(data: &Path, id: &str) -> GameStart {
    if let Some(appimage) = steam_appimage() {
        return GameStart { exe: steam_script_path(data, id), launch: String::new(), appimage: Some(appimage) };
    }
    let (exe, pre) = start_command();
    GameStart { exe, launch: with_start_args(&pre, &format!("--play {id}")), appimage: None }
}

pub fn write_steam_script(data: &Path, name: &str, id: &str, appimage: &Path) -> std::io::Result<PathBuf> {
    let file = steam_script_path(data, id);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let q = |s: &str| format!("'{}'", s.replace('\'', "'\\''"));
    let body = format!(
        "#!/bin/sh\n# {name} from Steam, through RecompLauncher. Made by the launcher; it's made again when the game\n# is added to Steam again.\n# The AppImage drops Steam's LD_PRELOAD and Vulkan layer variables on its way in, so Steam's\n# overlay is kept aside here for the game (Steam Link and Remote Play find its window through it).\nRL_STEAM_OVERLAY=\"$(printf '%s' \"$LD_PRELOAD\" | tr ': ' '\\n\\n' | grep gameoverlayrenderer | tr '\\n' ' ')\"\nexport RL_STEAM_OVERLAY\nexec {} --play {} \"$@\"\n",
        q(&appimage.to_string_lossy()),
        q(id),
        name = name.replace(['\n', '\r'], " "),
    );
    fs::write(&file, body)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755))?;
    }
    Ok(file)
}

/// The desktop entry an open Steam adds a game from (add_to_open_steam): it reads the name, the program
/// and the icon out of it. Beside the game's launch script, which it starts.
fn steam_entry(name: &str, script: &Path, icon: &str) -> String {
    let line = |s: &str| s.replace(['\n', '\r'], " ");
    let dir = script.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    format!("[Desktop Entry]\nType=Application\nName={}\nExec=\"{}\"\nPath={dir}\nIcon={}\nCategories=Game;\nTerminal=false\n", line(name), script.display(), line(icon))
}

/// The link that has an open Steam add the program in a desktop entry as a non-Steam game.
fn steam_add_link(entry: &Path) -> String {
    let path: String = entry
        .to_string_lossy()
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") })
        .collect();
    format!("steam://addnonsteamgame/{path}")
}

/// Can this Steam add a game while it's open (add_to_open_steam)? Only one that starts games through a
/// launch script (steam_appimage). Steam from Flathub has a /tmp of its own, and may not see the
/// launcher's folder.
pub fn open_steam_adds(steam: &Path) -> bool {
    steam_appimage().is_some() && !steam.to_string_lossy().contains("/.var/app/com.valvesoftware.Steam")
}

/// Have the open Steam add a game itself, from its launch script: the way SteamOS's own Add to Steam does
/// it (steamos-add-to-steam), so nothing has to restart and it works in Gaming Mode. Steam answers
/// nothing: whether it did shows in its shortcuts.vdf. Only for a Steam that can (open_steam_adds).
#[cfg_attr(windows, allow(unused_variables))]
pub fn add_to_open_steam(steam: &Path, name: &str, script: &Path, icon: &str) -> std::io::Result<()> {
    #[cfg(test)]
    if STEAM_OPEN.get().is_some() {
        STEAM_ASKED.set(STEAM_ASKED.get() + 1);
        return Ok(());
    }
    let entry = script.with_extension("desktop");
    fs::write(&entry, steam_entry(name, script, icon))?;
    // Steam takes the link only from a program on this PC: one that can make this file.
    fs::OpenOptions::new().create(true).append(true).open("/tmp/addnonsteamgamefile")?.set_modified(std::time::SystemTime::now())?;
    #[cfg(not(windows))]
    {
        let link = steam_add_link(&entry);
        let mut ch = steam_cmd(steam, &[&link], &link, false).spawn()?;
        std::thread::spawn(move || {
            let _ = ch.wait();
        });
    }
    Ok(())
}

/// RecompLauncher itself in Steam, opening in Big Picture mode (for a Steam Deck's Gaming Mode, or
/// Steam's own Big Picture).
pub fn launcher_to_steam(steam: &Path, art: &[(&str, Vec<u8>, &str)]) -> Result<usize, Error> {
    write_entry(steam, "RecompLauncher", "--bigpicture", &launcher_icon(), art)
}

/// How a shortcut starts the launcher: the program and the arguments that go before its own.
/// Run as a Flatpak, the program inside the sandbox isn't on the PC at all: a shortcut starts it
/// with `flatpak run <app id>`.
pub fn start_command() -> (PathBuf, Vec<String>) {
    if crate::flatpak::sandboxed() {
        if let Ok(id) = std::env::var("FLATPAK_ID") {
            return (PathBuf::from("/usr/bin/flatpak"), vec!["run".into(), id]);
        }
    }
    (start_path(), vec![])
}

/// `args` after the arguments `start_command` puts first, as one command line.
fn with_start_args(pre: &[String], args: &str) -> String {
    pre.iter().map(|a| quote_arg(a)).chain((!args.is_empty()).then(|| args.to_string())).collect::<Vec<_>>().join(" ")
}

/// The launcher's picture for Steam. As a Flatpak, the copy the PC's own icon folder holds (the
/// sandbox's /app doesn't exist outside it).
fn launcher_icon() -> String {
    if crate::flatpak::sandboxed() {
        if let Some(icon) = flatpak_icon() {
            return icon;
        }
    }
    if crate::nix_managed() {
        if let Some(icon) = nix_icon() {
            return icon;
        }
    }
    launcher_exe().to_string_lossy().to_string()
}

/// The icon beside the Nix wrapper the PC starts (a profile's bin, see start_path): the profile's
/// share/icons survives updates, where the program's own store path is gone after the next one.
fn nix_icon() -> Option<String> {
    let wrapper = PathBuf::from(std::env::var_os("RL_START_PATH")?);
    let profile = wrapper.parent()?.parent()?;
    let icon = profile.join("share/icons/hicolor/512x512/apps/recomplauncher.png");
    icon.is_file().then(|| icon.to_string_lossy().to_string())
}

fn flatpak_icon() -> Option<String> {
    let id = std::env::var("FLATPAK_ID").ok()?;
    let info = fs::read_to_string("/.flatpak-info").ok()?;
    icon_in(&info, &id)
}

/// `app-path` in /.flatpak-info is <installation>/app/<id>/<arch>/<branch>/<commit>/files; the
/// installation's exports folder has the icon.
fn icon_in(info: &str, id: &str) -> Option<String> {
    let app_path = info.lines().find_map(|l| l.trim().strip_prefix("app-path="))?;
    let root = app_path.split(&format!("/app/{id}/")).next().filter(|r| r.len() < app_path.len())?;
    Some(format!("{root}/exports/share/icons/hicolor/512x512/apps/{id}.png"))
}

/// The program Steam should start: the AppImage itself on Linux when it's one, else this program.
/// A package that wraps the launcher (the Nix one runs it inside Steam's runtime environment)
/// sets RL_START_PATH to its wrapper. Started directly, this program would run outside the
/// wrapper, from a store path that is gone after the next update.
pub fn start_path() -> PathBuf {
    let set = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_file());
    set("APPIMAGE").or_else(|| set("RL_START_PATH")).unwrap_or_else(launcher_exe)
}

/// Is this a Steam Deck? Its firmware says so (Jupiter is the LCD model, Galileo the OLED).
pub fn is_steam_deck() -> bool {
    if !cfg!(target_os = "linux") {
        return false;
    }
    // The machine doesn't change while the launcher runs: read once.
    static DECK: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *DECK.get_or_init(steam_deck_now)
}

fn steam_deck_now() -> bool {
    let (product, vendor) = dmi();
    device_of(&product, &vendor).is_some_and(|name| name.starts_with("Steam Deck"))
}

/// The handheld this is, by name, from the maker's product name (DMI on Linux, the BIOS keys in the
/// registry on Windows): None on a normal PC. `cpu` catches handheld chips under another name.
pub fn handheld_name(cpu: &str) -> Option<&'static str> {
    let (product, vendor) = dmi();
    handheld_of(&product, &vendor, cpu)
}

/// A handheld PC, by its maker's name or its chip.
pub fn is_handheld(cpu: &str) -> bool {
    handheld_name(cpu).is_some()
}

fn handheld_of(product: &str, vendor: &str, cpu: &str) -> Option<&'static str> {
    device_of(product, vendor).or_else(|| handheld_chip(cpu).then_some("Other handheld"))
}

fn device_of(product: &str, vendor: &str) -> Option<&'static str> {
    let p = product.to_lowercase();
    let v = vendor.to_lowercase();
    Some(match () {
        _ if p == "jupiter" => "Steam Deck LCD",
        _ if p == "galileo" => "Steam Deck OLED",
        _ if v == "valve" => "Steam Deck",
        _ if p.contains("rc72l") || p.contains("ally x") => "ROG Ally X",
        _ if p.contains("rc71l") || p.contains("rog ally") => "ROG Ally",
        // Lenovo names them by machine type: 83E1 is the Legion Go, 83L3/83N6/83Q2/83Q3 the Go S.
        _ if ["83l3", "83n6", "83q2", "83q3"].iter().any(|m| p.starts_with(m)) || p.contains("legion go s") => "Legion Go S",
        _ if p.starts_with("83e1") || p.contains("legion go") => "Legion Go",
        _ if p.contains("claw") && (v.contains("micro-star") || v.contains("msi")) => "MSI Claw",
        _ => return None,
    })
}

#[cfg(target_os = "linux")]
fn dmi() -> (String, String) {
    let read = |f: &str| fs::read_to_string(format!("/sys/devices/virtual/dmi/id/{f}")).unwrap_or_default().trim().to_string();
    let vendor = read("board_vendor");
    (read("product_name"), if vendor.is_empty() { read("sys_vendor") } else { vendor })
}

#[cfg(windows)]
fn dmi() -> (String, String) {
    use crate::win::{reg_str, HKLM};
    let get = |n: &str| reg_str(HKLM, r"HARDWARE\DESCRIPTION\System\BIOS", n).unwrap_or_default();
    let vendor = get("BaseBoardManufacturer");
    (get("SystemProductName"), if vendor.is_empty() { get("SystemManufacturer") } else { vendor })
}

#[cfg(not(any(windows, target_os = "linux")))]
fn dmi() -> (String, String) {
    (String::new(), String::new())
}

/// One of the chips only handhelds have (Steam Deck, ROG Ally, Legion Go, MSI Claw A8).
fn handheld_chip(cpu: &str) -> bool {
    let c = cpu.to_lowercase();
    c.contains("custom apu 0405") || c.contains("custom apu 0932") || c.contains(" z1") || c.contains(" z2")
}

/// A file of Steam's: None when this account has none yet. One that's there but can't be read (another
/// program holds it, its drive stopped answering) is an error, never "none": written then, it would
/// hold only what the launcher adds, and everything the player had in it would be gone.
pub fn steam_file(file: &Path) -> std::io::Result<Option<Vec<u8>>> {
    match fs::read(file) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Write a file of Steam's through a temporary copy beside it, on the disk before it takes the file's
/// place: Steam never finds half of one, and the old one stays when the writing breaks off. One
/// writer at a time (steam_sync::Busy): two would write into the same copy.
pub fn write_whole(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = file.with_extension("recomplauncher-tmp");
    // Who may read it stays as it was.
    let allowed = fs::metadata(file).ok().map(|m| m.permissions());
    let made = write_new(&tmp, bytes, allowed).and_then(|_| fs::rename(&tmp, file));
    if made.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    made
}

fn write_new(file: &Path, bytes: &[u8], allowed: Option<fs::Permissions>) -> std::io::Result<()> {
    let mut out = fs::File::create(file)?;
    out.write_all(bytes)?;
    if let Some(p) = allowed {
        out.set_permissions(p)?;
    }
    out.sync_all()
}

fn write_entry(steam: &Path, name: &str, launch: &str, icon: &str, art: &[(&str, Vec<u8>, &str)]) -> Result<usize, Error> {
    write_entry_with(steam, name, start_command(), launch, icon, art)
}

fn write_entry_with(steam: &Path, name: &str, start: (PathBuf, Vec<String>), launch: &str, icon: &str, art: &[(&str, Vec<u8>, &str)]) -> Result<usize, Error> {
    let (exe, pre) = start;
    let exe_s = exe.to_string_lossy().to_string();
    let dir = exe.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let launch = with_start_args(&pre, launch);
    let launch = launch.as_str();
    let users = steam_users(steam);
    if users.is_empty() {
        return Err(Error::Msg("Sign in to Steam once on this PC first.".into()));
    }
    let mut done = 0;
    for u in &users {
        let cfg = u.join("config");
        fs::create_dir_all(&cfg)?;
        let file = cfg.join("shortcuts.vdf");
        // One that can't be read, or with something in it the launcher can't: leave the player's
        // shortcuts alone rather than write a file with only this game in it.
        let Ok(old) = steam_file(&file) else { continue };
        if let Some(o) = &old {
            if !o.is_empty() && parse_vdf(o).is_none() {
                continue;
            }
            keep_backup(&cfg, o);
        }
        let (bytes, app_id) = add_shortcut(old.as_deref(), name, &exe_s, &dir, launch, icon);
        write_whole(&file, &bytes)?;
        save_art(&cfg, app_id, art)?;
        done += 1;
    }
    if done == 0 {
        return Err(Error::Msg("Steam's list of non-Steam games has something in it the launcher can't read, so it left it as it is. Add the game from Steam instead: Add a Game, then Add a Non-Steam Game.".into()));
    }
    Ok(done)
}

/// The shortcuts file as it was before the launcher first touched it stays as the backup.
pub fn keep_backup(cfg: &Path, old: &[u8]) {
    let backup = cfg.join("shortcuts.vdf.recomplauncher-backup");
    if !backup.exists() {
        let _ = write_whole(&backup, old);
    }
}

const ART_EXTS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
const ART_SUFFIXES: [&str; 4] = ["p", "_hero", "", "_logo"];

/// A game's pictures in an account's grid folder, named after its app id.
pub fn save_art(cfg: &Path, app_id: u32, art: &[(&str, Vec<u8>, &str)]) -> std::io::Result<()> {
    let grid = cfg.join("grid");
    fs::create_dir_all(&grid)?;
    for (suffix, data, ext) in art {
        if data.is_empty() {
            continue;
        }
        // The same picture saved before in another format would be the one Steam shows.
        for old in ART_EXTS {
            let _ = fs::remove_file(grid.join(format!("{app_id}{suffix}.{old}")));
        }
        fs::write(grid.join(format!("{app_id}{suffix}.{ext}")), data)?;
    }
    Ok(())
}

/// The pictures save_art put there, for a game that left Steam.
pub fn remove_art(cfg: &Path, app_id: u32) {
    let grid = cfg.join("grid");
    for suffix in ART_SUFFIXES {
        for ext in ART_EXTS {
            let _ = fs::remove_file(grid.join(format!("{app_id}{suffix}.{ext}")));
        }
    }
}

/// A shortcut to `target` at `stem` (.lnk on Windows, .desktop elsewhere), written the way
/// `desktop_shortcut` writes one, for tests.
#[cfg(test)]
pub(crate) fn write_for_test(stem: &Path, target: &Path, direct: bool) -> Made {
    write_game_for_test(stem, target, (!direct).then_some("test"))
}

/// The same, through the launcher to `game`. None: a direct one.
#[cfg(test)]
fn write_game_for_test(stem: &Path, target: &Path, game: Option<&str>) -> Made {
    let args = game.map(|g| format!("--play {g}")).unwrap_or_default();
    let game = game.map(str::to_string);
    #[cfg(windows)]
    {
        let file = stem.with_extension("lnk");
        let s = crate::win::Shortcut { file: file.clone(), target: target.to_path_buf(), args, dir: PathBuf::new(), icon: None, description: "Test".into() };
        crate::win::make_shortcut(s).unwrap();
        lnk_made(file, false, target.to_path_buf(), game)
    }
    #[cfg(not(windows))]
    {
        let file = stem.with_extension("desktop");
        fs::write(&file, format!("[Desktop Entry]\nType=Application\n{} {args}\n", exec_start(target))).unwrap();
        Made { file, menu: false, target: target.to_path_buf(), direct: game.is_none(), game }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn why_steam_cant_restart_is_said_before_the_question() {
        let said = |restart| steam_step(true, Some("Not here."), restart).unwrap_err().to_string();
        assert_eq!([said(false), said(true)], ["Not here.", "Not here."]);
    }

    #[test]
    fn an_open_steam_is_asked_about_first() {
        assert_eq!(steam_step(true, None, false).unwrap(), SteamNow::Ask);
        assert_eq!(steam_step(true, None, true).unwrap(), SteamNow::Restart);
    }

    #[test]
    fn a_closed_steam_needs_no_question() {
        assert_eq!(steam_step(false, Some("Not here."), false).unwrap(), SteamNow::Closed);
    }

    /// A Steam folder where these accounts have signed in, with nothing in their lists.
    fn steam_with(name: &str, accounts: &[&str]) -> PathBuf {
        let d = shortcut_dir(name);
        for a in accounts {
            fs::create_dir_all(d.join("userdata").join(a).join("config")).unwrap();
        }
        d
    }

    fn list_of(steam: &Path, account: &str) -> PathBuf {
        steam.join("userdata").join(account).join("config/shortcuts.vdf")
    }

    fn add_hopper(steam: &Path) -> Result<usize, Error> {
        write_entry_with(steam, "Hopper", (PathBuf::from("/opt/recomplauncher"), vec![]), "--play hopper", "", &[])
    }

    fn names_in(file: &Path) -> Vec<String> {
        let text = String::from_utf8_lossy(&fs::read(file).unwrap()).to_string();
        ["Skyracer", "Hopper"].iter().filter(|n| text.contains(**n)).map(|n| n.to_string()).collect()
    }

    #[test]
    fn a_steam_list_that_cant_be_read_is_not_taken_for_an_empty_one() {
        let d = steam_with("unreadable", &["11"]);
        // A folder where the list should be: reading it fails, and it's there.
        fs::create_dir_all(list_of(&d, "11")).unwrap();
        assert!(steam_file(&list_of(&d, "11")).is_err());
        let said = add_hopper(&d).unwrap_err().to_string();
        assert!(said.starts_with("Steam's list of non-Steam games has something in it the launcher can't read"), "{said}");
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_steam_list_the_launcher_may_not_read_keeps_the_players_games() {
        use std::os::unix::fs::PermissionsExt;
        let d = steam_with("not-allowed", &["11", "22"]);
        let file = list_of(&d, "11");
        let had = add_shortcut(None, "Skyracer", "/opt/skyracer", "/opt", "", "").0;
        fs::write(&file, &had).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o200)).unwrap();
        // The administrator reads every file, so there is nothing to see there.
        if fs::read(&file).is_err() {
            assert_eq!(add_hopper(&d).unwrap(), 1, "the other account still gets it");
            fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
            assert_eq!(fs::read(&file).unwrap(), had);
            assert_eq!(names_in(&list_of(&d, "22")), ["Hopper"]);
        }
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_account_with_no_steam_list_yet_gets_one() {
        let d = steam_with("first", &["11"]);
        assert_eq!(add_hopper(&d).unwrap(), 1);
        assert_eq!(names_in(&list_of(&d, "11")), ["Hopper"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_open_steam_is_told_the_games_name_and_launch_script() {
        let entry = steam_entry("Hopper\nExec=other", Path::new("/home/me/My Games/steam-launch/hopper.sh"), "/home/me/icon.png");
        let lines: Vec<&str> = entry.lines().collect();
        assert!(lines.contains(&"Name=Hopper Exec=other"), "{entry}");
        assert!(lines.contains(&"Exec=\"/home/me/My Games/steam-launch/hopper.sh\""), "{entry}");
        assert!(lines.contains(&"Icon=/home/me/icon.png"), "{entry}");
        assert_eq!(lines.iter().filter(|l| l.starts_with("Exec=")).count(), 1);
    }

    #[test]
    fn the_add_link_holds_the_whole_path_as_one_part() {
        assert_eq!(steam_add_link(Path::new("/home/me/My Games/pok\u{e9}.desktop")), "steam://addnonsteamgame/%2Fhome%2Fme%2FMy%20Games%2Fpok%C3%A9.desktop");
    }

    #[test]
    fn a_game_added_to_steam_goes_beside_the_ones_there() {
        let d = steam_with("beside", &["11"]);
        let file = list_of(&d, "11");
        fs::write(&file, add_shortcut(None, "Skyracer", "/opt/skyracer", "/opt", "", "").0).unwrap();
        add_hopper(&d).unwrap();
        assert_eq!(names_in(&file), ["Skyracer", "Hopper"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn steams_list_is_swapped_whole_never_written_in_place() {
        let d = steam_with("whole", &["11"]);
        let file = list_of(&d, "11");
        let had = add_shortcut(None, "Skyracer", "/opt/skyracer", "/opt", "", "").0;
        fs::write(&file, &had).unwrap();
        // A second name for the same file: written in place, it would change under this one too.
        let same = d.join("same.vdf");
        fs::hard_link(&file, &same).unwrap();
        add_hopper(&d).unwrap();
        assert_eq!(fs::read(&same).unwrap(), had);
        let left = fs::read_dir(file.parent().unwrap()).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|x| x == "recomplauncher-tmp")).count();
        assert_eq!(left, 0);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_write_that_breaks_off_leaves_the_file_and_nothing_beside_it() {
        let d = shortcut_dir("breaks-off");
        // A folder with something in it can't be replaced by a file.
        fs::create_dir_all(d.join("list.vdf/kept")).unwrap();
        assert!(write_whole(&d.join("list.vdf"), b"new").is_err());
        assert!(d.join("list.vdf/kept").is_dir());
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_written_whole_stays_as_private_as_it_was() {
        use std::os::unix::fs::PermissionsExt;
        let d = shortcut_dir("private");
        let file = d.join("list.vdf");
        fs::write(&file, b"old").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        write_whole(&file, b"new").unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let _ = fs::remove_dir_all(&d);
    }

    fn shortcut_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-shortcuts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn uninstalling_takes_away_only_the_shortcuts_the_launcher_made() {
        let d = shortcut_dir("remove");
        let ours = write_for_test(&d.join("Hookshot"), &d.join("recomplauncher"), false);
        // The game's own installer put one next to it, into the same game's folder.
        let theirs = write_for_test(&d.join("Hookshot (installer)"), &d.join("Hookshot/hookshot"), false);
        assert_eq!(remove_made(std::slice::from_ref(&ours), false), 1);
        assert!(!ours.file.exists());
        assert!(theirs.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_shortcut_already_gone_is_no_trouble() {
        let d = shortcut_dir("gone");
        let missing = Made { file: d.join("Nothing.desktop"), menu: false, target: d.join("recomplauncher"), direct: false, game: None };
        assert_eq!(remove_made(&[missing], false), 0);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_shortcut_written_over_by_someone_else_stays() {
        let d = shortcut_dir("replaced");
        let ours = write_for_test(&d.join("Hookshot"), &d.join("recomplauncher"), false);
        // Another program made a shortcut of the same name since, to something else.
        write_for_test(&d.join("Hookshot"), &d.join("Other/other"), false);
        assert_eq!(remove_made(std::slice::from_ref(&ours), false), 0);
        assert!(ours.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn uninstalling_one_version_keeps_the_others_shortcut_of_the_same_name() {
        // Switch Completely wrote the new version's over the old one's and was cut short before it
        // recorded it.
        let d = shortcut_dir("same-name");
        let old = write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("hookshot"));
        write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("longshot"));
        assert_eq!(remove_made(std::slice::from_ref(&old), false), 0);
        assert!(old.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_move_leaves_another_games_shortcut_of_the_same_name() {
        let d = shortcut_dir("move-other");
        let old = write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("hookshot"));
        write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("other"));
        let moved = move_made(&[old], "longshot", |_| panic!("made one")).unwrap();
        assert!(moved.new.is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_move_cut_short_is_finished_the_next_time() {
        let d = shortcut_dir("move-again");
        let old = write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("hookshot"));
        let make = |_| Ok(vec![write_game_for_test(&d.join("Zelda"), &d.join("recomplauncher"), Some("longshot"))]);
        make(false).unwrap();
        let moved = move_made(&[old], "longshot", make).unwrap();
        assert_eq!(moved.new[0].game.as_deref(), Some("longshot"));
        assert!(moved.new[0].file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_shortcut_recorded_without_its_game_is_known_by_its_program() {
        let d = shortcut_dir("old-record");
        let mut ours = write_for_test(&d.join("Hookshot"), &d.join("recomplauncher"), false);
        ours.game = None;
        assert_eq!(remove_made(std::slice::from_ref(&ours), false), 1);
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(not(windows))]
    #[test]
    fn a_desktop_entry_changed_to_start_something_else_stays_even_with_the_old_command_as_an_action() {
        let d = shortcut_dir("action");
        let ours = write_for_test(&d.join("Hookshot"), &d.join("recomplauncher"), false);
        let changed = format!("[Desktop Entry]\nExec=\"{}\"\n\n[Desktop Action old]\n{} --play test\n", d.join("Other/other").display(), exec_start(&ours.target));
        fs::write(&ours.file, changed).unwrap();
        assert_eq!(remove_made(std::slice::from_ref(&ours), false), 0);
        assert!(ours.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_direct_shortcut_stays_while_the_games_files_do() {
        let d = shortcut_dir("direct-stays");
        let direct = write_for_test(&d.join("Hookshot"), &d.join("Hookshot/hookshot"), true);
        assert_eq!(remove_made(std::slice::from_ref(&direct), true), 0);
        assert!(direct.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_shortcut_through_the_launcher_goes_even_when_the_games_files_stay() {
        let d = shortcut_dir("launcher-goes");
        let ours = write_for_test(&d.join("Hookshot"), &d.join("recomplauncher"), false);
        assert_eq!(remove_made(std::slice::from_ref(&ours), true), 1);
        assert!(!ours.file.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_direct_shortcut_goes_with_the_games_files() {
        let d = shortcut_dir("direct-goes");
        let direct = write_for_test(&d.join("Hookshot"), &d.join("Hookshot/hookshot"), true);
        assert_eq!(remove_made(std::slice::from_ref(&direct), false), 1);
        assert!(!direct.file.exists());
        let _ = fs::remove_dir_all(&d);
    }

    // The launcher's shortcut at `stem`, in the app menu when `menu`.
    fn ours_at(d: &Path, stem: &str, menu: bool) -> Made {
        let mut m = write_for_test(&d.join(stem), &d.join("recomplauncher"), false);
        m.menu = menu;
        m
    }

    #[test]
    fn moving_shortcuts_makes_the_new_ones_before_the_old_ones_go() {
        let d = shortcut_dir("move");
        let old = vec![ours_at(&d, "Hookshot", false), ours_at(&d, "Hookshot menu", true)];
        let mut asked = vec![];
        let new = move_made(&old, "new", |menu| {
            // Both old ones are still there while each new one is made.
            assert!(old.iter().all(|m| m.file.is_file()));
            asked.push(menu);
            Ok(vec![ours_at(&d, if menu { "Longshot menu" } else { "Longshot" }, menu)])
        })
        .unwrap()
        .new;
        assert_eq!(asked, [false, true]);
        assert_eq!(new.len(), 2);
        assert!(new.iter().all(|m| m.file.is_file()));
        assert!(old.iter().all(|m| !m.file.exists()));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn moving_shortcuts_keeps_the_old_ones_when_a_new_one_cant_be_made() {
        let d = shortcut_dir("move-fails");
        let old = vec![ours_at(&d, "Hookshot", false)];
        let r = move_made(&old, "new", |_| Err(Error::Msg("Couldn't find your desktop folder.".into())));
        assert!(r.is_err());
        assert!(old[0].file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn moving_shortcuts_keeps_the_old_ones_when_a_new_one_isnt_on_disk() {
        let d = shortcut_dir("move-missing");
        let old = vec![ours_at(&d, "Hookshot", false)];
        let ghost = Made { file: d.join("Longshot.desktop"), menu: false, target: d.join("recomplauncher"), direct: false, game: None };
        let r = move_made(&old, "new", |_| Ok(vec![ghost.clone()]));
        assert!(r.is_err());
        assert!(old[0].file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_failed_move_puts_back_the_old_shortcut_a_new_one_was_written_over() {
        // Same name on the desktop; then the app menu one can't be made.
        let d = shortcut_dir("move-undo");
        let old = vec![ours_at(&d, "Ocarina of Time", false), ours_at(&d, "Ocarina of Time menu", true)];
        let was = fs::read(&old[0].file).unwrap();
        let r = move_made(&old, "new", |menu| {
            if menu {
                return Err(Error::Msg("Couldn't add it to your app menu.".into()));
            }
            Ok(vec![write_for_test(&d.join("Ocarina of Time"), &d.join("longshot"), false)])
        });
        assert!(r.is_err());
        assert_eq!(fs::read(&old[0].file).unwrap(), was);
        assert!(still_ours(&old[0]));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_failed_move_takes_away_the_new_shortcuts_it_made() {
        let d = shortcut_dir("move-undo-new");
        let old = vec![ours_at(&d, "Hookshot", false), ours_at(&d, "Hookshot menu", true)];
        let first = d.join("Longshot");
        let r = move_made(&old, "new", |menu| {
            if menu {
                return Err(Error::Msg("Couldn't add it to your app menu.".into()));
            }
            Ok(vec![ours_at(&d, "Longshot", false)])
        });
        assert!(r.is_err());
        assert!(!first.with_extension(if cfg!(windows) { "lnk" } else { "desktop" }).exists());
        assert!(old.iter().all(|m| m.file.is_file()));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_old_shortcut_that_cant_be_deleted_is_left_with_the_old_version() {
        let d = shortcut_dir("move-stuck");
        let held = d.join("held");
        fs::create_dir_all(&held).unwrap();
        let old = vec![ours_at(&held, "Hookshot", false)];
        let lock = Held::on(&old[0].file);
        let r = move_made(&old, "new", |_| Ok(vec![ours_at(&d, "Longshot", false)]));
        drop(lock);
        let moved = r.unwrap();
        assert_eq!(moved.new.len(), 1);
        assert_eq!(moved.left, old);
        let _ = fs::remove_dir_all(&d);
    }

    /// A file that can't be deleted while this is kept: open without letting it be deleted on
    /// Windows (which deletes read-only files), in a read-only folder elsewhere.
    struct Held {
        #[cfg(windows)]
        _open: fs::File,
        #[cfg(not(windows))]
        dir: PathBuf,
    }

    impl Held {
        fn on(file: &Path) -> Held {
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                // FILE_SHARE_READ only: others can read it, not delete it.
                let open = fs::OpenOptions::new().read(true).share_mode(1).open(file).unwrap();
                Held { _open: open }
            }
            #[cfg(not(windows))]
            {
                use std::os::unix::fs::PermissionsExt;
                let dir = file.parent().unwrap().to_path_buf();
                fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
                Held { dir }
            }
        }
    }

    #[cfg(not(windows))]
    impl Drop for Held {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.dir, fs::Permissions::from_mode(0o755));
        }
    }

    #[test]
    fn a_new_shortcut_with_the_old_ones_name_stays() {
        // Show Game Names on: both versions' shortcuts are called after the game.
        let d = shortcut_dir("move-same");
        let old = vec![ours_at(&d, "Ocarina of Time", false)];
        let new = move_made(&old, "new", |_| Ok(vec![ours_at(&d, "Ocarina of Time", false)])).unwrap().new;
        assert_eq!(new.len(), 1);
        assert!(new[0].file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn moving_shortcuts_leaves_out_one_the_launcher_didnt_make() {
        let d = shortcut_dir("move-not-ours");
        let ours = ours_at(&d, "Hookshot", false);
        // The player deleted the menu one, and someone else wrote over the place of another.
        let deleted = Made { file: d.join("Hookshot menu.desktop"), menu: true, target: d.join("recomplauncher"), direct: false, game: None };
        let mut replaced = ours_at(&d, "Hookshot copy", false);
        write_for_test(&d.join("Hookshot copy"), &d.join("Other/other"), false);
        replaced.menu = true;
        let mut asked = vec![];
        move_made(&[ours, deleted, replaced.clone()], "new", |menu| {
            asked.push(menu);
            Ok(vec![ours_at(&d, "Longshot", menu)])
        })
        .unwrap();
        assert_eq!(asked, [false]);
        assert!(replaced.file.is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(not(windows))]
    #[test]
    fn a_quick_failure_runs_steam_again_unscoped() {
        assert!(failed_at_once(std::time::Duration::from_millis(300)));
    }

    #[cfg(not(windows))]
    #[test]
    fn a_failure_after_steam_ran_is_left_alone() {
        assert!(!failed_at_once(std::time::Duration::from_secs(60)));
    }

    #[cfg(not(windows))]
    #[test]
    fn steam_scope_name_is_an_app_steam_scope() {
        let name = steam_scope_name();
        let random = name.strip_prefix("app-steam-").and_then(|r| r.strip_suffix(".scope")).unwrap();
        assert!(!random.is_empty() && random.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn a_flatpak_starts_with_flatpak_run() {
        let pre = vec!["run".to_string(), "com.recomplauncher.RecompLauncher".to_string()];
        assert_eq!(with_start_args(&pre, "--play abc"), "run com.recomplauncher.RecompLauncher --play abc");
        assert_eq!(with_start_args(&[], "--bigpicture"), "--bigpicture");
        assert_eq!(with_start_args(&pre, ""), "run com.recomplauncher.RecompLauncher");
    }

    #[test]
    fn the_launcher_icon_outside_the_sandbox() {
        let id = "com.recomplauncher.RecompLauncher";
        let user = "[Instance]
app-path=/home/a/.local/share/flatpak/app/com.recomplauncher.RecompLauncher/x86_64/master/0f3a/files
";
        assert_eq!(icon_in(user, id).as_deref(), Some("/home/a/.local/share/flatpak/exports/share/icons/hicolor/512x512/apps/com.recomplauncher.RecompLauncher.png"));
        let system = "[Instance]
app-path=/var/lib/flatpak/app/com.recomplauncher.RecompLauncher/x86_64/stable/9/files
";
        assert!(icon_in(system, id).unwrap().starts_with("/var/lib/flatpak/exports/"));
        assert_eq!(icon_in("[Instance]
", id), None);
        assert_eq!(icon_in("app-path=/somewhere/else/files
", id), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn no_pipe_no_reader() {
        assert!(!pipe_has_reader(Path::new("/nonexistent/steam.pipe")));
    }

    #[test]
    fn both_steams_pipes() {
        let [own, flathub] = steam_pipes(Path::new("/home/a"));
        assert_eq!(own, Path::new("/home/a/.steam/steam.pipe"));
        assert_eq!(flathub, Path::new("/home/a/.var/app/com.valvesoftware.Steam/.steam/steam.pipe"));
    }

    #[test]
    fn knows_handhelds_by_name() {
        assert_eq!(device_of("Jupiter", "Valve"), Some("Steam Deck LCD"));
        assert_eq!(device_of("Galileo", "Valve"), Some("Steam Deck OLED"));
        assert_eq!(device_of("ROG Ally RC71L_RC71L", "ASUSTeK COMPUTER INC."), Some("ROG Ally"));
        assert_eq!(device_of("ROG Ally X RC72LA_RC72LA", "ASUSTeK COMPUTER INC."), Some("ROG Ally X"));
        assert_eq!(device_of("83E1", "LENOVO"), Some("Legion Go"));
        assert_eq!(device_of("83L3", "LENOVO"), Some("Legion Go S"));
        assert_eq!(device_of("Claw A1M", "Micro-Star International Co., Ltd."), Some("MSI Claw"));
        assert_eq!(device_of("MS-7C91", "Micro-Star International Co., Ltd."), None);
        assert_eq!(device_of("To Be Filled By O.E.M.", "ASRock"), None);
    }

    #[test]
    fn a_claw_with_a_laptop_chip_is_a_handheld() {
        let chip = "Intel(R) Core(TM) Ultra 7 155H";
        assert_eq!(handheld_of("Claw A1M", "Micro-Star International Co., Ltd.", chip), Some("MSI Claw"));
        assert_eq!(handheld_of("MS-7C91", "Micro-Star International Co., Ltd.", chip), None);
    }

    #[test]
    fn a_handheld_chip_counts_under_an_unknown_name() {
        assert_eq!(handheld_of("Unknown", "Unknown", "AMD Ryzen Z1 Extreme"), Some("Other handheld"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn started_by_steam_goes_by_what_steam_sets() {
        let only = |name: &'static str| move |k: &str| (k == name).then(|| "1".to_string());
        assert!(started_by_steam(&only("SteamOverlayGameId"), || false));
        assert!(started_by_steam(&only("SteamEnv"), || false));
        // A player can set this one themselves, to run Proton outside Steam.
        assert!(!started_by_steam(&only("STEAM_COMPAT_CLIENT_INSTALL_PATH"), || false));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_launcher_under_a_steam_process_is_started_by_steam() {
        assert!(started_by_steam(&|_| None, || true));
    }

    #[test]
    fn vdf_round_trip_and_add() {
        let (first, id) = add_shortcut(None, "Zelda 64: Recompiled", r"C:\RL\recomplauncher.exe", r"C:\RL", "--play zelda64recomp", "");
        let top = parse_vdf(&first).unwrap();
        assert_eq!(write_vdf(&top), first);
        let Node::Map(list) = &top[0].1 else { panic!() };
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].1.str("AppName"), "Zelda 64: Recompiled");
        assert!(id & 0x8000_0000 != 0);
        // A second game goes in as entry "1"; adding the first again doesn't duplicate it.
        let (two, _) = add_shortcut(Some(&first), "Banjo", r"C:\RL\recomplauncher.exe", r"C:\RL", "--play banjo", "");
        let (again, _) = add_shortcut(Some(&two), "Zelda 64: Recompiled", r"C:\RL\recomplauncher.exe", r"C:\RL", "--play zelda64recomp", "");
        let Node::Map(list) = &parse_vdf(&again).unwrap()[0].1 else { panic!() };
        assert_eq!(list.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), vec!["0", "1"]);
    }

    #[test]
    fn keeps_other_programs_entries() {
        // Entries written by Steam itself, with a 64-bit field the launcher doesn't use.
        let other = vec![("shortcuts".to_string(), Node::Map(vec![("0".into(), Node::Map(vec![("appid".into(), Node::Int(-5)), ("AppName".into(), Node::Str("Other".into())), ("Exe".into(), Node::Str("\"x.exe\"".into())), ("Big".into(), Node::U64(1 << 40))]))]))];
        let bytes = write_vdf(&other);
        let (out, _) = add_shortcut(Some(&bytes), "Banjo", "rl.exe", ".", "--play banjo", "");
        let Node::Map(list) = &parse_vdf(&out).unwrap()[0].1 else { panic!() };
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].1.str("AppName"), "Other");
        assert_eq!(list[0].1.get("Big"), Some(&Node::U64(1 << 40)));
    }

    #[test]
    fn a_launch_script_says_which_game_it_plays() {
        let d = std::env::temp_dir().join(format!("rl-steam-script-game-{}", std::process::id()));
        let f = write_steam_script(&d, "Game", "cogbox--gow2", Path::new("/apps/RL.AppImage")).unwrap();
        assert_eq!(script_game(&d, &f.to_string_lossy()).as_deref(), Some("cogbox--gow2"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_program_outside_the_launch_scripts_folder_is_no_game() {
        assert_eq!(script_game(Path::new("/data"), "/usr/bin/dolphin-emu"), None);
    }

    #[test]
    fn steam_starts_a_script_that_keeps_its_overlay_for_the_game() {
        let d = std::env::temp_dir().join(format!("rl-steam-script-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let f = write_steam_script(&d, "It's a Game", "metroidprime2port", Path::new("/home/me/Apps/Recomp Launcher's.AppImage")).unwrap();
        let body = fs::read_to_string(&f).unwrap();
        assert!(body.starts_with("#!/bin/sh\n"));
        assert!(body.contains("grep gameoverlayrenderer"));
        assert!(body.contains("export RL_STEAM_OVERLAY"));
        // Quoted for the shell, even with a space and an apostrophe in the path.
        assert!(body.contains("exec '/home/me/Apps/Recomp Launcher'\\''s.AppImage' --play 'metroidprime2port' \"$@\""), "{body}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o755);
            // It runs: the overlay out of a mixed preload list is what reaches the program.
            let fake = d.join("fake.sh");
            fs::write(&fake, "#!/bin/sh\necho \"$RL_STEAM_OVERLAY|$1|$2\"\n").unwrap();
            fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
            let s2 = write_steam_script(&d, "Game", "g", &fake).unwrap();
            let out = std::process::Command::new(&s2).env("LD_PRELOAD", "/x/libfoo.so:/steam/ubuntu12_64/gameoverlayrenderer.so").output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "/steam/ubuntu12_64/gameoverlayrenderer.so |--play|g");
        }
        // Added again the new way, the older entry for the same game is replaced, not doubled.
        let (old, _) = add_shortcut(None, "Game", "/apps/RL.AppImage", "/apps", "--play g", "");
        let (both, _) = add_shortcut(Some(&old), "Game", &f.to_string_lossy(), "/x", "", "");
        let top = parse_vdf(&both).unwrap();
        let Node::Map(list) = &top[0].1 else { panic!() };
        assert_eq!(list.len(), 1);
        let _ = fs::remove_dir_all(&d);
    }
}
