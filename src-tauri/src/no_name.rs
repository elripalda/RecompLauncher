//! Takes the player's name out of a log before it leaves the PC: in a report to RecompLauncher, in
//! an issue on GitHub and in the zip of logs. Home folders and the user name become "~".

use regex_lite::Regex;
use std::path::Path;
use std::sync::OnceLock;

/// The player on this PC: their home folder in every form a log shows it, longest first, and what
/// they're called there.
struct Player {
    homes: Vec<String>,
    names: Vec<String>,
    /// A line without any of these has nothing to hide. In lower case.
    signs: Vec<String>,
}

/// Names a log uses as ordinary words.
const COMMON: [&str; 12] = ["user", "users", "admin", "administrator", "deck", "steam", "steamuser", "home", "root", "guest", "public", "default"];
/// A shorter name would change ordinary words in the log.
const SHORTEST: usize = 3;

/// `text` without the player's name.
pub fn hide(text: &str) -> String {
    static PLAYER: OnceLock<Player> = OnceLock::new();
    hide_for(PLAYER.get_or_init(Player::here), text)
}

/// The same for a file's bytes. The ones that aren't UTF-8 stay as they are, so a log in an old
/// Japanese or Windows encoding keeps its text. A name written with such letters stays in it, and
/// so does everything in a UTF-16 log, which has a zero after each letter.
pub fn hide_bytes(bytes: &[u8]) -> Vec<u8> {
    let part = |chunk: std::str::Utf8Chunk| [hide(chunk.valid()).as_bytes(), chunk.invalid()].concat();
    bytes.utf8_chunks().flat_map(part).collect()
}

/// For the window, which writes the issues on GitHub itself.
#[tauri::command(async)]
pub fn hide_name(texts: Vec<String>) -> Vec<String> {
    texts.iter().map(|text| hide(text)).collect()
}

impl Player {
    fn here() -> Player {
        let user = std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default();
        let Some(home) = dirs::home_dir() else { return Player::new(vec![], vec![user]) };
        let real = std::fs::canonicalize(&home).ok();
        let homes = home_forms(&home.to_string_lossy(), real.as_deref().map(Path::to_string_lossy).as_deref(), &user);
        let folder = home.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        Player::new(homes, vec![user, folder])
    }

    fn new(homes: Vec<String>, names: Vec<String>) -> Player {
        // The names stay as they're written: some letters are two in lower case (İ), and swap goes letter by letter.
        let mut names = names;
        names.retain(|n| n.chars().count() >= SHORTEST && !COMMON.contains(&n.to_lowercase().as_str()));
        names.dedup();
        let lower_names = names.iter().map(|n| n.to_lowercase());
        let folders = homes.iter().filter_map(|h| h.rsplit(['/', '\\']).next()).map(str::to_lowercase);
        let mut signs: Vec<String> = ["home", "users", "media"].map(String::from).into_iter().chain(folders).chain(lower_names).collect();
        signs.sort();
        signs.dedup();
        Player { homes, names, signs }
    }
}

/// Every way a home folder shows up in a log: as it is, its real path (/home is a link to
/// /var/home on Bazzite and Silverblue), Wine's view of it (Z:\home\me, and C:\users\me inside a
/// prefix) and on Windows the \\?\ long form. Longest first, so a shorter one never cuts a longer
/// one in half.
fn home_forms(home: &str, real: Option<&str>, user: &str) -> Vec<String> {
    let strip = |p: &str| p.strip_prefix(r"\\?\").unwrap_or(p).trim_end_matches(['/', '\\']).to_string();
    let mut base = vec![strip(home)];
    if let Some(r) = real.map(strip) {
        base.push(r);
    }
    let mut forms = vec![];
    for b in base.into_iter().filter(|b| b.len() > 1) {
        if b.starts_with('/') {
            forms.push(format!("Z:{}", b.replace('/', "\\")));
            if !user.is_empty() {
                forms.push(format!(r"C:\users\{user}"));
            }
        } else if b.as_bytes().get(1) == Some(&b':') {
            forms.push(format!(r"\\?\{b}"));
        }
        forms.push(b);
    }
    let mut seen = std::collections::HashSet::new();
    forms.retain(|f| seen.insert(f.to_lowercase()));
    forms.sort_by_key(|f| std::cmp::Reverse(f.len()));
    forms
}

fn hide_for(player: &Player, text: &str) -> String {
    text.split_inclusive('\n').map(|line| hide_in_line(player, line)).collect()
}

fn hide_in_line(player: &Player, line: &str) -> String {
    let lower = line.to_lowercase();
    // Most lines of a log have none of it, and a log can be megabytes long.
    if !player.signs.iter().any(|sign| lower.contains(sign)) {
        return line.to_string();
    }
    let mut out = String::with_capacity(line.len());
    let mut from = 0;
    // Web addresses stay as they are.
    for address in web_addresses(line) {
        out += &hide_in_text(player, &line[from..address.start]);
        out += &line[address.clone()];
        from = address.end;
    }
    out + &hide_in_text(player, &line[from..])
}

fn web_addresses(line: &str) -> Vec<std::ops::Range<usize>> {
    static ADDRESS: OnceLock<Regex> = OnceLock::new();
    let address = ADDRESS.get_or_init(|| Regex::new(r#"[A-Za-z][\w+.-]*://[^/\s"'<>]+[^\s"'<>]*"#).unwrap());
    let part_of_a_word = |at: usize| line[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || "_+.-".contains(c));
    let a_file = |at: usize| line[at..].get(..5).is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"));
    address.find_iter(line).map(|m| m.range()).filter(|r| !part_of_a_word(r.start) && !a_file(r.start)).collect()
}

fn hide_in_text(player: &Player, text: &str) -> String {
    static DRIVE: OnceLock<Regex> = OnceLock::new();
    static ELSEWHERE: OnceLock<Regex> = OnceLock::new();
    // Whose removable drive it is: /run/media/<name>/<drive>.
    let drive = DRIVE.get_or_init(|| Regex::new(r#"(?i)([\\/]run[\\/]media[\\/])[^\\/\s"'~]+([\\/])"#).unwrap());
    // A path from another PC, known by how it starts: a drive, /var or /mnt/c, and then the home
    // folder. Further on in a path, a folder called home or users is the game's or a prefix's own.
    let elsewhere = ELSEWHERE.get_or_init(|| Regex::new(r#"(?i)(^|[^\w./\\~-]|file://|\\\\\?\\|-I)(?:[A-Z]:)?(?:[\\/]var|[\\/]mnt[\\/][A-Z])?[\\/](?:home|users)[\\/][^\\/\s"']+"#).unwrap());
    let mut text = text.to_string();
    for home in &player.homes {
        text = without_folder(&text, home);
    }
    let text = drive.replace_all(&text, "${1}~${2}");
    let mut text = elsewhere.replace_all(&text, "${1}~").into_owned();
    for name in &player.names {
        text = without_word(&text, name);
    }
    text
}

/// `text` with "~" for each `folder`, written with either slash, and a Windows one in any case.
fn without_folder(text: &str, folder: &str) -> String {
    let any_case = folder.starts_with('\\') || folder.as_bytes().get(1) == Some(&b':');
    let slash = |c: char| c == '/' || c == '\\';
    let same = |a: char, b: char| a == b || (slash(a) && slash(b)) || (any_case && a.to_lowercase().eq(b.to_lowercase()));
    let goes_on = |c: char| c.is_ascii_alphanumeric() || "_.-".contains(c);
    swap(text, folder, same, |_, after| !after.is_some_and(goes_on))
}

/// `text` with "~" for each `name` that stands on its own, in any case.
fn without_word(text: &str, name: &str) -> String {
    let same = |a: char, b: char| a.to_lowercase().eq(b.to_lowercase());
    let letter = |c: char| c.is_alphanumeric() || c == '_';
    swap(text, name, same, |before, after| !before.is_some_and(letter) && !after.is_some_and(letter))
}

/// `text` with "~" wherever `what` is, letter by letter by `same`, and `fits` the letters around it.
fn swap(text: &str, what: &str, same: impl Fn(char, char) -> bool, fits: impl Fn(Option<char>, Option<char>) -> bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(letter) = rest.chars().next() {
        let found = after_match(rest, what, &same).filter(|after| fits(out.chars().next_back(), after.chars().next()));
        if let Some(after) = found {
            out.push('~');
            rest = after;
            continue;
        }
        out.push(letter);
        rest = &rest[letter.len_utf8()..];
    }
    out
}

/// What's left of `text` after `what` at its start, or None when it doesn't start with it.
fn after_match<'a>(text: &'a str, what: &str, same: &impl Fn(char, char) -> bool) -> Option<&'a str> {
    let mut left = text.chars();
    what.chars().all(|w| left.next().is_some_and(|c| same(c, w))).then(|| left.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn player(home: &str, real: &str, user: &str) -> Player {
        Player::new(home_forms(home, Some(real), user), vec![user.to_string()])
    }

    fn on_linux(text: &str) -> String {
        hide_for(&player("/home/marlo", "/var/home/marlo", "marlo"), text)
    }

    fn on_windows(text: &str) -> String {
        hide_for(&player(r"C:\Users\Marlo", r"\\?\C:\Users\Marlo", "Marlo"), text)
    }

    #[test]
    fn home_folder_forms_on_a_system_with_a_linked_home() {
        let forms = home_forms("/home/marlo", Some("/var/home/marlo"), "marlo");
        assert_eq!(forms, [r"Z:\var\home\marlo", "/var/home/marlo", r"C:\users\marlo", r"Z:\home\marlo", "/home/marlo"]);
    }

    #[test]
    fn home_folder_forms_on_windows() {
        let forms = home_forms(r"C:\Users\Marlo", Some(r"\\?\C:\Users\Marlo"), "Marlo");
        assert_eq!(forms, [r"\\?\C:\Users\Marlo", r"C:\Users\Marlo"]);
    }

    #[test]
    fn home_folder_forms_on_a_mac() {
        assert_eq!(home_forms("/Users/marlo/", Some("/Users/marlo"), "marlo"), [r"Z:\Users\marlo", r"C:\users\marlo", "/Users/marlo"]);
    }

    #[test]
    fn a_linux_home_folder_goes_in_every_form_a_log_shows_it() {
        assert_eq!(on_linux("at /var/home/marlo/.local/share/x.so"), "at ~/.local/share/x.so");
        assert_eq!(on_linux("at /home/marlo/Games/a.bin"), "at ~/Games/a.bin");
        assert_eq!(on_linux("open file:///home/marlo/x.html"), "open file://~/x.html");
        assert_eq!(on_linux("cc -I/home/marlo/inc"), "cc -I~/inc");
        assert_eq!(on_linux(r"wine: Z:\home\marlo\Games\a.exe"), r"wine: ~\Games\a.exe");
        assert_eq!(on_linux(r"wine: Z:\var\home\marlo\b.exe"), r"wine: ~\b.exe");
        assert_eq!(on_linux(r"prefix C:\users\marlo\AppData\c.dll"), r"prefix ~\AppData\c.dll");
        assert_eq!(on_linux(r"mixed Z:/home/marlo\d.dll"), r"mixed ~\d.dll");
    }

    #[test]
    fn a_windows_home_folder_goes_in_any_case_and_in_its_long_form() {
        assert_eq!(on_windows(r"load \\?\C:\Users\Marlo\AppData\x.dll"), r"load ~\AppData\x.dll");
        assert_eq!(on_windows(r"load c:\users\marlo\y.dll"), r"load ~\y.dll");
        assert_eq!(on_windows("load C:/Users/Marlo/z.dll"), "load ~/z.dll");
        assert_eq!(on_windows("open file:///C:/Users/Marlo/x.html"), "open file:///~/x.html");
    }

    #[test]
    fn a_removable_drive_hides_whose_it_is() {
        assert_eq!(on_linux("on /run/media/marlo/SD/a.bin"), "on /run/media/~/SD/a.bin");
        assert_eq!(on_linux("on /run/media/deck/SD/b.bin"), "on /run/media/~/SD/b.bin");
        assert_eq!(on_linux(r"wine: Z:\run\media\deck\SD\c.exe"), r"wine: Z:\run\media\~\SD\c.exe");
    }

    #[test]
    fn the_user_name_goes_as_a_whole_word_in_any_case() {
        assert_eq!(on_linux("Hello Marlo, MARLO signed in; marlowe stays"), "Hello ~, ~ signed in; marlowe stays");
    }

    #[test]
    fn a_name_with_an_accent_goes_too() {
        let zoe = player("/home/zoë", "/home/zoë", "zoë");
        assert_eq!(hide_for(&zoe, "Hello ZOË at /home/zoë/x"), "Hello ~ at ~/x");
    }

    #[test]
    fn a_name_with_a_letter_that_is_two_in_lower_case_goes_too() {
        let ipek = player("/home/ipek", "/home/ipek", "İpek");
        assert_eq!(hide_for(&ipek, "Hello İpek, İPEK signed in"), "Hello ~, ~ signed in");
    }

    #[test]
    fn a_file_address_in_capitals_is_a_path_like_any_other() {
        assert_eq!(on_linux("open FILE:///home/marlo/x.html"), "open FILE://~/x.html");
        assert_eq!(on_linux("open File://localhost/home/marlo/x.html"), "open File://localhost~/x.html");
    }

    #[test]
    fn a_short_name_or_a_word_a_log_uses_anyway_stays() {
        for name in ["deck", "steam", "user", "admin", "home", "al"] {
            let text = format!("the {name} said hi");
            assert_eq!(hide_for(&Player::new(vec![], vec![name.to_string()]), &text), text);
        }
    }

    #[test]
    fn a_path_from_another_pc_loses_its_home_folder_by_its_shape() {
        for path in ["/var/home/someone/x", "/Users/someone/x", "/mnt/c/Users/someone/x"] {
            assert_eq!(on_linux(&format!("a {path}")), "a ~/x");
        }
        for path in [r"Z:\home\someone\x", r"Z:\var\home\someone\x"] {
            assert_eq!(on_linux(&format!("a {path}")), r"a ~\x");
        }
        assert_eq!(on_linux("d file:///home/someone/x"), "d file://~/x");
        assert_eq!(on_linux("e -I/home/someone/inc"), "e -I~/inc");
        assert_eq!(on_linux(r"f \\?\C:\Users\someone\x"), r"f \\?\~\x");
    }

    #[test]
    fn a_folder_called_home_or_users_inside_a_path_stays() {
        for path in ["/romfs/home/banner.arc", r"D:\Games\Foo\data\home\menu.bin", "../data/users/list.txt"] {
            let text = format!("failed to open {path}");
            assert_eq!(on_linux(&text), text);
        }
    }

    #[test]
    fn a_prefix_keeps_its_place_and_loses_the_players_name() {
        assert_eq!(on_linux("/home/marlo/.local/share/x/pfx/drive_c/users/steamuser/AppData/a"), "~/.local/share/x/pfx/drive_c/users/steamuser/AppData/a");
        assert_eq!(on_linux("/games/pfx/drive_c/users/marlo/AppData/a"), "/games/pfx/drive_c/users/~/AppData/a");
        assert_eq!(on_linux("/home/marlo/home/a.bin"), "~/home/a.bin");
    }

    #[test]
    fn web_addresses_stay_as_they_are() {
        for address in ["https://github.com/Users/foo", "https://example.com/home/marlo/page", "http://host/run/media/marlo/x"] {
            let text = format!("see {address} by ~\n");
            assert_eq!(on_linux(&text.replace('~', "marlo")), text);
        }
    }

    #[test]
    fn every_line_of_a_log_is_looked_at_and_the_others_stay() {
        assert_eq!(on_linux("start\r\nat /home/marlo/a\r\n\r\nend"), "start\r\nat ~/a\r\n\r\nend");
    }

    #[test]
    fn a_log_in_utf_16_stays_as_it_is() {
        let bytes: Vec<u8> = "ready".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(hide_bytes(&bytes), bytes);
    }

    #[test]
    fn a_log_that_isnt_utf_8_keeps_its_text_and_loses_the_home_folder() {
        // "起動" in Shift-JIS, before and after a path.
        let start = [0x8b, 0x4e, 0x93, 0xae];
        let log = [&start[..], b" /home/someone/a ", &start[..]].concat();
        assert_eq!(hide_bytes(&log), [&start[..], b" ~/a ", &start[..]].concat());
    }
}
