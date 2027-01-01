//! The setup file of a program a plugin brings. It's a recomplauncher.json with three parts of its
//! own, which a recomp's file can't have: `player_games` (player_games.rs), `{game_id}` in the
//! settings files' values, and a list in a settings file's `new`. They're taken out before the rest
//! is read, so the standard never gets to know them.

use crate::player_games::{self, Takes};
use crate::profile::{Lines, Profile};
use serde_json::Value;

/// A list in `new` of one of the settings files.
struct List {
    config: usize,
    key: String,
    lines: Vec<String>,
}

/// The program's file. Its own parts are read only here.
pub(crate) fn read(raw: &Value) -> serde_json::Result<Profile> {
    let (rest, takes, lists) = apart(raw);
    let mut p: Profile = serde_json::from_value(rest)?;
    p.player_games = takes;
    for list in lists {
        p.config[list.config].new.insert(list.key, Lines(list.lines));
    }
    Ok(p)
}

/// The file without its own parts: what has to fit the standard.
pub(crate) fn standard_part(raw: &Value) -> Value {
    apart(raw).0
}

fn apart(raw: &Value) -> (Value, Option<Takes>, Vec<List>) {
    let mut rest = raw.clone();
    let takes = rest.as_object_mut().and_then(|o| o.remove("player_games"));
    let takes = takes.and_then(|v| player_games::read(&v).ok());
    let mut lists = vec![];
    let configs = rest.get_mut("config").and_then(Value::as_array_mut);
    for (config, c) in configs.into_iter().flatten().enumerate() {
        let Some(new) = c.get_mut("new").and_then(Value::as_object_mut) else { continue };
        lists.extend(new.iter().filter_map(|(key, v)| Some(List { config, key: key.clone(), lines: texts(v)? })));
        new.retain(|_, v| texts(v).is_none());
    }
    (rest, takes, lists)
}

/// A list of texts. Another list stays where it is, so it's reported as any wrong value is.
fn texts(v: &Value) -> Option<Vec<String>> {
    v.as_array()?.iter().map(|x| x.as_str().map(String::from)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Installed;
    use crate::plugin_games::AddedBy;
    use crate::profile;
    use serde_json::json;
    use std::path::{Path, PathBuf};

    fn with_list() -> Value {
        json!({ "format": 1, "config": [{ "format": "ini", "file": [{ "path": "{install}/a.ini" }], "new": { "Up": ["W", "Pad"], "Plain": "1" } }] })
    }

    fn with_player_games() -> Value {
        json!({ "format": 1, "start": { "program": ["emu"] }, "player_games": { "types": ["iso"], "args": ["{game}"] } })
    }

    fn with_game_id() -> Value {
        json!({ "format": 1, "config": [{ "format": "ini", "file": [{ "path": "{install}/a.ini" }], "always": { "Card": "{game_id}.card" } }] })
    }

    fn standard(raw: Value) -> serde_json::Result<Profile> {
        serde_json::from_value(raw)
    }

    /// A folder with this recomplauncher.json in it.
    fn folder(name: &str, file: Value) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-plugin-setup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("recomplauncher.json"), file.to_string()).unwrap();
        d
    }

    fn game_in(d: &Path) -> Installed {
        Installed { id: "emu".into(), path: d.to_path_buf(), ..Default::default() }
    }

    fn program_in(d: &Path) -> Installed {
        let by = AddedBy { kind: Some("emulator".into()), ..Default::default() };
        Installed { added_by: Some(by), ..game_in(d) }
    }

    /// The settings file a start makes.
    fn settings_of(name: &str, p: &Profile) -> String {
        let d = folder(name, json!({}));
        p.prepare(&d, None).unwrap();
        let text = std::fs::read_to_string(d.join("a.ini")).unwrap_or_default();
        let _ = std::fs::remove_dir_all(d);
        text
    }

    #[test]
    fn player_games_in_a_recomps_file_is_left_out() {
        assert!(standard(with_player_games()).unwrap().player_games.is_none());
    }

    #[test]
    fn player_games_in_a_programs_file_is_read() {
        assert_eq!(read(&with_player_games()).unwrap().player_games.unwrap().types, ["iso"]);
    }

    #[test]
    fn a_recomps_file_with_a_list_in_new_cant_be_used() {
        let why = profile::check_release_file(with_list().to_string().as_bytes()).unwrap_err();
        assert!(why.contains("should be text"), "{why}");
    }

    #[test]
    fn a_list_in_a_programs_file_is_read_beside_its_other_values() {
        let p = read(&with_list()).unwrap();
        assert_eq!(p.config[0].new["Up"].0, ["W", "Pad"]);
        assert_eq!(p.config[0].new["Plain"].0, ["1"]);
    }

    #[test]
    fn a_list_with_something_else_than_text_in_it_cant_be_used() {
        let raw = json!({ "format": 1, "config": [{ "format": "ini", "file": [], "new": { "a": ["1", 2] } }] });
        assert!(read(&raw).is_err());
    }

    #[test]
    fn a_game_id_in_a_recomps_file_is_plain_text() {
        let text = settings_of("plain-id", &standard(with_game_id()).unwrap());
        assert!(text.contains("{game_id}.card"), "{text}");
    }

    #[test]
    #[cfg(not(target_os = "android"))]
    fn the_same_file_has_player_games_only_for_a_plugins_program() {
        let d = folder("gate", with_player_games());
        let takes = |g: &Installed| profile::find_for(g, &Value::Null).unwrap().player_games.is_some();
        let (game, program) = (takes(&game_in(&d)), takes(&program_in(&d)));
        let _ = std::fs::remove_dir_all(d);
        assert_eq!((game, program), (false, true));
    }

    #[test]
    fn a_programs_file_with_a_list_has_no_problem_to_report() {
        let d = folder("problem", with_list());
        let (game, program) = (profile::installed_file(&game_in(&d)).is_some(), profile::installed_file(&program_in(&d)).is_some());
        let _ = std::fs::remove_dir_all(d);
        assert_eq!((game, program), (false, true));
    }

    #[test]
    fn what_is_wrong_in_a_programs_file_is_said_past_its_list() {
        let mut raw = with_list();
        raw["start"] = json!({ "program": "emu" });
        let why = profile::check_program_file(raw.to_string().as_bytes()).unwrap_err();
        assert!(why.contains("start.program"), "{why}");
    }
}
