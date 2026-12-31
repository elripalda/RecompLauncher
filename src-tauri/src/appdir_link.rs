//! The folder an unpacked AppImage is told it's in (APPDIR), for one whose start script breaks on it.
//!
//! An AppImage normally runs from a mounted folder with a plain name. The launcher unpacks it into
//! the library instead, and "Recomp Library" has a space. Some start scripts use $APPDIR without
//! quotes, so the shell cuts the path at the space and the program never starts. Those get a link to
//! the folder, at a path without one. Only APPDIR says it: the program still starts from its real
//! folder, by its real path.

use std::path::{Path, PathBuf};

/// The link for the program `exe` of the game `id`, made or put right for this start. None for
/// every program that doesn't need one, and when none can be made: it starts with its folder's path.
pub fn for_start(data: &Path, id: &str, exe: &Path, install: &Path) -> Option<PathBuf> {
    link_in(&places(data), id, exe, install)
}

/// Whether only a link gets this program started, so a shortcut to it has to go through the launcher.
pub fn needed(exe: &Path) -> bool {
    let root = exe.parent().filter(|_| exe.file_name().is_some_and(|n| n == "AppRun"));
    root.is_some_and(|r| cut_by_scripts(r) && used_without_quotes(r))
}

/// The links of a game that leaves the Library: its own, and any other into its folder (made under
/// an id it had before).
pub fn forget(data: &Path, id: &str, install: &Path) {
    let own = crate::library::folder_name(id);
    for link in places(data).iter().filter_map(|p| p.read_dir().ok()).flatten().flatten().map(|e| e.path()) {
        let Ok(to) = link.read_link() else { continue };
        let named = link.file_stem().is_some_and(|n| n == own.as_str());
        if named || to.starts_with(install) {
            let _ = std::fs::remove_file(&link);
        }
    }
}

/// Where links can be, best first: the launcher's data folder, and the system's folder for this
/// player's running programs when the way to the first has a space too (a home folder with one).
/// Both are the player's own. Never /tmp, where another user could put a link first.
fn places(data: &Path) -> Vec<PathBuf> {
    let running = std::env::var_os("XDG_RUNTIME_DIR").map(|d| PathBuf::from(d).join("recomplauncher"));
    [Some(data.to_path_buf()), running].into_iter().flatten().map(|d| d.join("appdir")).collect()
}

fn link_in(places: &[PathBuf], id: &str, exe: &Path, install: &Path) -> Option<PathBuf> {
    let root = exe.parent()?;
    let name = link_name(id, root, install);
    let links: Vec<PathBuf> = places.iter().filter(|p| p.is_absolute() && !cut_by_scripts(p)).map(|p| p.join(&name)).collect();
    // Every link the game had follows it, also to a folder that needs none: a settings file can have
    // the link's path in it.
    for link in links.iter().filter(|link| link.is_symlink()) {
        point(link, root);
    }
    if !needed(exe) {
        return None;
    }
    links.into_iter().find(|link| point(link, root))
}

/// The same name at every start, wherever the library is. An AppImage in a folder of the game's
/// (a setup tool) has its own after a dot, which `folder_name` never leaves in a name.
fn link_name(id: &str, root: &Path, install: &Path) -> String {
    let own = crate::library::folder_name(id);
    match root.strip_prefix(install) {
        Ok(inside) if !inside.as_os_str().is_empty() => format!("{own}.{}", crate::library::folder_name(&inside.to_string_lossy())),
        _ => own,
    }
}

/// Makes `link` lead to `root`. One that leads somewhere else is replaced in one move, so a game
/// that's running through it never finds it gone.
#[cfg(unix)]
fn point(link: &Path, root: &Path) -> bool {
    if link.read_link().is_ok_and(|to| to == root) {
        return true;
    }
    let Some(folder) = link.parent() else { return false };
    let mut new = link.as_os_str().to_os_string();
    new.push("~");
    let _ = std::fs::create_dir_all(folder);
    let _ = std::fs::remove_file(&new);
    std::os::unix::fs::symlink(root, &new).and_then(|_| std::fs::rename(&new, link)).is_ok()
}

#[cfg(not(unix))]
fn point(_: &Path, _: &Path) -> bool {
    false
}

/// A shell cuts a path without quotes at a space, a tab or a new line, and the list of libraries a
/// script passes on (LD_LIBRARY_PATH) is cut at a colon. Quotes, brackets and the rest do no harm.
fn cut_by_scripts(p: &Path) -> bool {
    p.to_string_lossy().contains(|c: char| c.is_whitespace() || c == ':')
}

/// Whether the AppImage's start script, or one of the hooks it reads, uses $APPDIR where nothing
/// quotes it: as a word of its own or right after a bracket, `$($APPDIR/tool)`.
fn used_without_quotes(root: &Path) -> bool {
    if !is_script(&root.join("AppRun")) {
        return false;
    }
    let start = std::fs::read(root.join("AppRun")).unwrap_or_default();
    let hooks = root.join("apprun-hooks").read_dir().into_iter().flatten().flatten().filter_map(|e| std::fs::read(e.path()).ok());
    std::iter::once(start).chain(hooks).any(|script| {
        let text = String::from_utf8_lossy(&script);
        text.lines().filter(|line| !line.trim_start().starts_with('#')).any(line_uses_it_without_quotes)
    })
}

fn line_uses_it_without_quotes(line: &str) -> bool {
    let starts_a_word = |c: char| c.is_whitespace() || "(`;|&".contains(c);
    let mut uses = line.match_indices("$APPDIR").chain(line.match_indices("${APPDIR"));
    uses.any(|(at, _)| at == 0 || line[..at].ends_with(starts_a_word))
}

/// Only the first two bytes: an AppRun can be the game itself, hundreds of megabytes big.
fn is_script(file: &Path) -> bool {
    use std::io::Read;
    let mut first = [0; 2];
    let read = std::fs::File::open(file).and_then(|mut f| f.read_exact(&mut first));
    read.is_ok() && first == *b"#!"
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    /// What linuxdeploy's checkrt hook does in Azahar, Cemu and RPCS3.
    const CUT: &str = "#!/bin/bash\nset -e\nFOUND=\"$($APPDIR/tool)\"\necho \"started $FOUND\"\n";

    /// A folder of its own for a test, away again at its end.
    struct Place(PathBuf);
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Place {
        fn new(name: &str) -> Place {
            let d = std::env::temp_dir().join(format!("rl-appdir-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            fs::create_dir_all(&d).unwrap();
            Place(d)
        }
        /// An unpacked AppImage in `folder`: its AppRun, and the tool the script runs.
        fn image(&self, folder: &str, script: &str) -> PathBuf {
            let root = self.0.join(folder);
            fs::create_dir_all(&root).unwrap();
            for (name, text) in [("AppRun", script), ("tool", "#!/bin/sh\necho tool\n")] {
                fs::write(root.join(name), text).unwrap();
                fs::set_permissions(root.join(name), fs::Permissions::from_mode(0o755)).unwrap();
            }
            root
        }
        fn data(&self) -> Vec<PathBuf> {
            vec![self.0.join("data/appdir")]
        }
        fn link(&self, root: &Path) -> Option<PathBuf> {
            link_in(&self.data(), "game", &root.join("AppRun"), root)
        }
    }

    fn says(root: &Path, appdir: &Path) -> String {
        let mut start = std::process::Command::new(root.join("AppRun"));
        start.env("APPDIR", appdir).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
        let out = crate::spawn_just_written(&mut start).unwrap().wait_with_output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    fn a_script_cut_at_the_space_starts_with_the_link() {
        let p = Place::new("starts");
        let root = p.image("Recomp Library/Game", CUT);
        assert_eq!(says(&root, &root), "", "without the link it doesn't start");
        assert_eq!(says(&root, &p.link(&root).unwrap()), "started tool");
    }

    #[test]
    fn a_hook_without_quotes_gets_the_link_too() {
        let p = Place::new("hook");
        let root = p.image("Recomp Library/Game", "#!/bin/bash\nsource \"$APPDIR/apprun-hooks/a.sh\"\n");
        assert_eq!(p.link(&root), None);
        fs::create_dir(root.join("apprun-hooks")).unwrap();
        fs::write(root.join("apprun-hooks/a.sh"), "x=$(readlink -f ${APPDIR:-.})\n").unwrap();
        assert!(p.link(&root).is_some());
    }

    #[test]
    fn a_script_with_quotes_starts_as_always() {
        let p = Place::new("quotes");
        let root = p.image("Recomp Library/Game", "#!/bin/sh\nappdir=${APPDIR:-.}\nexport A=\"$APPDIR/usr\"\nexec \"${APPDIR}/tool\"\n");
        assert_eq!(p.link(&root), None);
        assert!(!p.0.join("data").exists(), "nothing is made for it");
    }

    #[test]
    fn a_folder_without_a_space_needs_no_link() {
        let p = Place::new("plain");
        let root = p.image("Library/Game", CUT);
        assert_eq!(p.link(&root), None);
        assert!(!p.0.join("data").exists());
    }

    #[test]
    fn a_program_that_is_not_the_apprun_needs_no_link() {
        let p = Place::new("program");
        let root = p.image("Recomp Library/Game", CUT);
        assert_eq!(link_in(&p.data(), "game", &root.join("tool"), &root), None);
    }

    #[test]
    fn an_old_link_that_leads_elsewhere_is_replaced() {
        let p = Place::new("old");
        let root = p.image("Recomp Library/Game", CUT);
        fs::create_dir_all(&p.data()[0]).unwrap();
        symlink("/somewhere/else", p.data()[0].join("game")).unwrap();
        assert_eq!(p.link(&root).unwrap().read_link().unwrap(), root);
    }

    #[test]
    fn a_home_folder_with_a_space_uses_the_second_place() {
        let p = Place::new("home");
        let root = p.image("Recomp Library/Game", CUT);
        let places = [p.0.join("my home/appdir"), p.0.join("run/appdir")];
        let link = link_in(&places, "game", &root.join("AppRun"), &root).unwrap();
        assert_eq!(link, p.0.join("run/appdir/game"));
        assert_eq!(says(&root, &link), "started tool");
    }

    #[test]
    fn without_a_place_for_a_link_it_starts_as_always() {
        let p = Place::new("nowhere");
        let root = p.image("Recomp Library/Game", CUT);
        fs::write(p.0.join("file"), "").unwrap();
        let places = [p.0.join("my home/appdir"), p.0.join("file/appdir")];
        assert_eq!(link_in(&places, "game", &root.join("AppRun"), &root), None);
    }

    #[test]
    fn a_tool_in_a_folder_of_the_game_has_a_link_of_its_own() {
        let p = Place::new("tool");
        let game = p.image("Recomp Library/Game", CUT);
        let tool = p.image("Recomp Library/Game/Setup Tool", CUT);
        let link = link_in(&p.data(), "game", &tool.join("AppRun"), &game).unwrap();
        assert_eq!(link, p.data()[0].join("game.Setup-Tool"));
        assert_eq!(p.link(&game).unwrap().read_link().unwrap(), game);
        assert_eq!(link.read_link().unwrap(), tool);
    }

    /// The path a game wrote into its settings while it ran through the link.
    fn save_through(link: &Path) -> PathBuf {
        let save = link.join("save.dat");
        fs::write(&save, "42").unwrap();
        save
    }

    #[test]
    fn a_save_is_found_again_after_an_update() {
        let p = Place::new("update");
        let root = p.image("Recomp Library/Game", CUT);
        let save = save_through(&p.link(&root).unwrap());
        // An update: the new version takes the folder's place, and the save is carried over.
        let new = p.image("Recomp Library/new", CUT);
        fs::copy(root.join("save.dat"), new.join("save.dat")).unwrap();
        fs::remove_dir_all(&root).unwrap();
        fs::rename(&new, &root).unwrap();
        p.link(&root).unwrap();
        assert_eq!(fs::read_to_string(save).unwrap(), "42");
        assert_eq!(fs::read_to_string(root.join("save.dat")).unwrap(), "42", "beside the game itself");
    }

    #[test]
    fn a_save_is_found_again_after_moving_the_library() {
        let p = Place::new("moved");
        let root = p.image("Recomp Library/Game", CUT);
        let save = save_through(&p.link(&root).unwrap());
        fs::rename(p.0.join("Recomp Library"), p.0.join("Other Library")).unwrap();
        assert!(p.link(&p.0.join("Other Library/Game")).is_some());
        assert_eq!(fs::read_to_string(&save).unwrap(), "42");
        // To a folder that needs no link: the one it had still leads to the game.
        fs::rename(p.0.join("Other Library"), p.0.join("Library")).unwrap();
        assert_eq!(p.link(&p.0.join("Library/Game")), None);
        assert_eq!(fs::read_to_string(&save).unwrap(), "42");
    }

    #[test]
    fn a_save_is_found_again_after_the_link_is_made_anew() {
        let p = Place::new("anew");
        let root = p.image("Recomp Library/Game", CUT);
        let link = p.link(&root).unwrap();
        let save = save_through(&link);
        fs::remove_file(&link).unwrap();
        assert_eq!(p.link(&root).unwrap(), link, "the same path");
        assert_eq!(fs::read_to_string(save).unwrap(), "42");
    }

    #[test]
    fn a_link_in_the_second_place_follows_the_game_too() {
        let p = Place::new("both");
        let places = [p.0.join("data/appdir"), p.0.join("running/appdir")];
        let old = p.image("Old Library/Game", CUT);
        let second = link_in(&places[1..], "game", &old.join("AppRun"), &old).unwrap();
        let new = p.image("New Library/Game", CUT);
        assert_eq!(link_in(&places, "game", &new.join("AppRun"), &new), Some(places[0].join("game")));
        assert_eq!(second.read_link().unwrap(), new);
    }

    #[test]
    fn a_line_that_starts_with_it_or_has_it_after_a_semicolon_is_cut() {
        assert!(line_uses_it_without_quotes("$APPDIR/tool"));
        assert!(line_uses_it_without_quotes("set -e;$APPDIR/tool"));
        assert!(line_uses_it_without_quotes("cd /&&${APPDIR}/tool"));
        assert!(!line_uses_it_without_quotes("cd / && \"$APPDIR/tool\""));
    }

    #[test]
    fn a_comment_about_the_folder_needs_no_link() {
        let p = Place::new("comment");
        let root = p.image("Recomp Library/Game", "#!/bin/sh\n  # where $APPDIR is\nexec \"$APPDIR/tool\"\n");
        assert_eq!(p.link(&root), None);
    }

    #[test]
    fn a_removed_game_takes_only_its_own_links_along() {
        let p = Place::new("forget");
        let data = p.0.join("data");
        let game = p.image("Recomp Library/Game", CUT);
        let tool = p.image("Recomp Library/Game/Setup", CUT);
        let other = p.image("Recomp Library/Game 2", CUT);
        let links = [("game", &game, &game), ("game", &tool, &game), ("before", &game, &game), ("game-2", &other, &other)];
        let made: Vec<PathBuf> = links.iter().map(|(id, root, install)| link_in(&p.data(), id, &root.join("AppRun"), install).unwrap()).collect();
        forget(&data, "game", &game);
        let left: Vec<bool> = made.iter().map(|l| l.is_symlink()).collect();
        assert_eq!(left, [false, false, false, true]);
        assert!(game.join("AppRun").is_file(), "the game's folder is not touched");
    }
}
