//! "Wrong game info": a player says a game's listing is wrong (its console, art, About, name). It is
//! about the catalog, not about the game running, so it goes to the admin's Inbox through the same
//! path as Report a Problem (api/logs.php) with no logs and nothing about the PC.

/// What can be wrong, as the launcher sends it and as the Inbox reads it.
pub const WHAT: [(&str, &str); 5] = [
    ("console", "Console"),
    ("art", "Cover or art"),
    ("about", "About the game or platforms"),
    ("name", "Name"),
    ("other", "Something else"),
];

/// The game the report is about: its full id (a pack's own game keeps `<recomp>--<game>`), the
/// recomp it's installed as, its name and the release the player has.
pub struct About<'a> {
    pub id: &'a str,
    pub recomp: &'a str,
    pub name: &'a str,
    pub tag: &'a str,
}

/// The form sent to api/logs.php. `category` is "info"; a site that doesn't know it yet files it
/// under Other, so the head line says what it is either way. No `feedback`: the Inbox shows a
/// feedback tag in place of the category.
pub fn form(game: &About, what: &str, note: &str, contact: &str, version: &str) -> Result<Vec<(String, String)>, String> {
    let Some((_, label)) = WHAT.iter().find(|(k, _)| *k == what) else {
        return Err("Pick what's wrong with it.".into());
    };
    let clean = |s: &str, n: usize| s.chars().filter(|c| !c.is_control() || *c == '\n').take(n).collect::<String>();
    let contact = clean(contact.trim(), 120).replace('\n', " ");
    let mut head = format!("[Wrong game info] {label}");
    if !contact.is_empty() {
        head.push_str(&format!("\nReply to: {contact}"));
    }
    head.push_str(&format!("\nGame: {} ({} {})", clean(game.name, 120), game.id, game.tag));
    let note = clean(note.trim(), 1800);
    let body = format!("{head}\nRecompLauncher {version}\n\n{note}");
    Ok(vec![
        ("app".into(), game.recomp.into()),
        ("version".into(), game.tag.into()),
        ("category".into(), "info".into()),
        ("message".into(), body.trim_end().chars().take(2000).collect()),
        ("source".into(), "game".into()),
        ("game".into(), game.id.into()),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get<'a>(f: &'a [(String, String)], k: &str) -> &'a str {
        f.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).unwrap_or("")
    }

    const PACK: About = About { id: "esr--ps3", recomp: "esr", name: "Eternal Sonata (PS3)", tag: "v1.4.0" };

    #[test]
    fn carries_the_pick_the_game_and_the_version() {
        let f = form(&PACK, "console", "It says Xbox 360.", "", "0.95.0").unwrap();
        assert_eq!(get(&f, "category"), "info");
        assert_eq!(get(&f, "app"), "esr");
        assert_eq!(get(&f, "game"), "esr--ps3");
        assert_eq!(get(&f, "version"), "v1.4.0");
        assert_eq!(get(&f, "feedback"), "", "a feedback tag would hide the category in the Inbox");
        let msg = get(&f, "message");
        assert!(msg.starts_with("[Wrong game info] Console\n"), "{msg}");
        assert!(msg.contains("Game: Eternal Sonata (PS3) (esr--ps3 v1.4.0)"), "{msg}");
        assert!(msg.ends_with("It says Xbox 360."), "{msg}");
    }

    #[test]
    fn a_note_is_optional() {
        let f = form(&PACK, "art", "  ", "", "0.95.0").unwrap();
        assert!(get(&f, "message").ends_with("RecompLauncher 0.95.0"));
    }

    #[test]
    fn no_logs_or_pc_file_go_along() {
        let f = form(&PACK, "about", "", "", "0.95.0").unwrap();
        assert!(f.iter().all(|(k, _)| k != "name[]" && k != "text[]"));
    }

    #[test]
    fn an_unknown_pick_is_refused() {
        assert!(form(&PACK, "price", "", "", "0.95.0").is_err());
    }

    #[test]
    fn the_contact_is_what_the_player_typed_on_one_line() {
        let f = form(&PACK, "name", "", " me@x\nfoo ", "0.95.0").unwrap();
        assert!(get(&f, "message").contains("\nReply to: me@x foo\n"));
    }
}
