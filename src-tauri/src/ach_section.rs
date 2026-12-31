//! `achievements` and `leaderboards` in a recomplauncher.json, checked for the developer who writes
//! them (the Developer tab). Only checked: a game's list always comes from the website, so the launcher
//! never plays from them, and a mistake in it can't stop a game. That's also why it isn't a field of
//! `profile::Profile` or `games::Game`, where a wrong type would refuse the whole file.
//!
//! The rules for one entry are read from the schema, so they're written in one place. Here is
//! only what a schema can't say: numbers used twice, and what a console asks for.

use crate::ach::X360_ADDED_FROM;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// The two lists a game can have, which work by the same rules.
struct Kind {
    key: &'static str,
    /// What a mistake calls the list, one entry of it, and an entry before its number.
    list: &'static str,
    entry: &'static str,
    number: &'static str,
}
const ACHIEVEMENTS: Kind = Kind { key: "achievements", list: "It", entry: "Achievement", number: "#" };
const LEADERBOARDS: Kind = Kind { key: "leaderboards", list: "\"leaderboards\"", entry: "Leaderboard", number: "Leaderboard #" };
pub const KEYS: [&str; 2] = [ACHIEVEMENTS.key, LEADERBOARDS.key];

/// What's said about one game's lists.
#[derive(Debug, Default, PartialEq)]
pub struct Checked {
    /// With any of these nothing of it is used.
    pub wrong: Vec<String>,
    /// Fields that aren't part of the format: skipped.
    pub skipped: Vec<String>,
}

fn rules(kind: &Kind) -> &'static Value {
    static SCHEMA: OnceLock<Value> = OnceLock::new();
    let schema = SCHEMA.get_or_init(|| serde_json::from_str(include_str!("../../docs/recomplauncher.schema.json")).unwrap_or_default());
    &schema["definitions"][kind.key]
}

/// Checks what a file says for one game: `at` is the object with the lists in it, the file itself or
/// an entry of `games`. `console` is empty when it isn't known.
pub fn check(at: &Value, console: &str) -> Checked {
    let mut found = Checked::default();
    match at.get(ACHIEVEMENTS.key) {
        Some(list) => check_list(list, &ACHIEVEMENTS, console, &mut found),
        None => found.wrong.push("\"leaderboards\" needs \"achievements\" beside it, in the same place.".into()),
    }
    if let Some(list) = at.get(LEADERBOARDS.key) {
        check_list(list, &LEADERBOARDS, console, &mut found);
    }
    found
}

fn check_list(list: &Value, kind: &Kind, console: &str, found: &mut Checked) {
    let rules = rules(kind);
    let Some(entries) = list.as_array() else {
        found.wrong.push(format!("{} has to be a list, in [ ].", kind.list));
        return;
    };
    let most = rules["maxItems"].as_u64().unwrap_or(u64::MAX);
    if entries.is_empty() {
        found.wrong.push(format!("{} is empty. Leave it out when the game has no {}.", kind.list, kind.key));
    }
    if entries.len() as u64 > most {
        found.wrong.push(format!("{} has {} {}, and {most} is the most.", kind.list, entries.len(), kind.key));
    }
    let mut seen = BTreeSet::new();
    for (n, entry) in entries.iter().enumerate() {
        let id = entry["id"].as_u64();
        let name = id.map_or_else(|| format!("{} {} in the list", kind.entry, n + 1), |id| format!("{}{id}", kind.number));
        check_entry(entry, &rules["items"], &name, found);
        if console == "x360" {
            check_x360(entry, kind, id, &name, found);
        }
        if id.is_some_and(|id| !seen.insert(id)) {
            found.wrong.push(format!("{name} is used twice. Each one needs a number of its own."));
        }
    }
    let memory_rules: Vec<Value> = entries.iter().map(|e| json!({"trigger": memory_rule(e)})).collect();
    found.wrong.extend(crate::ach::memory_refused(&json!({"console": console, "achievements": memory_rules})));
}

/// An entry's rule on the console's memory: an achievement's `trigger` or a leaderboard's `mem`.
fn memory_rule(entry: &Value) -> Option<&Value> {
    entry.get("trigger").or_else(|| entry.get("mem"))
}

fn check_entry(entry: &Value, rules: &Value, name: &str, found: &mut Checked) {
    let Some(fields) = entry.as_object() else {
        found.wrong.push(format!("{name} has to be an object, in {{ }}."));
        return;
    };
    for needed in texts(&rules["required"]).filter(|k| !fields.contains_key(*k)) {
        found.wrong.push(format!("{name} needs \"{needed}\"."));
    }
    for (key, value) in fields {
        let Some(rule) = rules["properties"].get(key) else {
            found.skipped.push(format!("\"{key}\" in {name}"));
            continue;
        };
        if !fits(value, rule) {
            // Its description starts with what it has to be.
            let has_to_be = rule["description"].as_str().unwrap_or("").split(". ").next().unwrap_or("").trim_end_matches('.');
            found.wrong.push(format!("{name}: \"{key}\" doesn't fit. {has_to_be}."));
        }
    }
    let breaks = |keyword: &str| rules.get(keyword).is_some_and(|rule| keyword_fits(entry, keyword, rule) == Some(false));
    if breaks("anyOf") {
        found.wrong.push(format!("{name} needs \"event\" or \"trigger\", or nothing unlocks it."));
    }
    if breaks("not") {
        found.wrong.push(format!("{name}: a \"win\" can't be a bonus."));
    }
}

fn check_x360(entry: &Value, kind: &Kind, id: Option<u64>, name: &str, found: &mut Checked) {
    let own_achievements = kind.key == ACHIEVEMENTS.key;
    if let Some(id) = id.filter(|id| own_achievements && *id < X360_ADDED_FROM) {
        let right = X360_ADDED_FROM + id.saturating_sub(1);
        found.wrong.push(format!("{name}: use {right} instead. On Xbox 360 the numbers below {X360_ADDED_FROM} are the game's own achievements."));
    }
    if memory_rule(entry).is_none() {
        return;
    }
    found.wrong.push(if own_achievements {
        format!("{name}: on Xbox 360 your own achievements unlock by \"event\" only, so take \"trigger\" out.")
    } else {
        format!("{name}: on Xbox 360 your game sends the results itself, so take \"mem\" out.")
    });
}

fn texts(list: &Value) -> impl Iterator<Item = &str> {
    list.as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// Whether a value fits a schema rule. Only the keywords the section's rules use; a test says when
/// the schema gets one that isn't here.
fn fits(value: &Value, rule: &Value) -> bool {
    let Some(rule) = rule.as_object() else { return true };
    rule.iter().all(|(keyword, want)| keyword_fits(value, keyword, want).unwrap_or(true))
}

/// None for a keyword that only describes, or that isn't known here.
fn keyword_fits(value: &Value, keyword: &str, want: &Value) -> Option<bool> {
    Some(match keyword {
        "type" => match want.as_str()? {
            "integer" => value.is_i64() || value.is_u64(),
            "string" => value.is_string(),
            "boolean" => value.is_boolean(),
            _ => return None,
        },
        "minimum" => value.as_i64()? >= want.as_i64()?,
        "maximum" => value.as_u64()? <= want.as_u64()?,
        "maxLength" => value.as_str()?.chars().count() as u64 <= want.as_u64()?,
        "pattern" => regex_lite::Regex::new(want.as_str()?).ok()?.is_match(value.as_str()?),
        "enum" => want.as_array()?.contains(value),
        "const" => value == want,
        "required" => texts(want).all(|k| value.get(k).is_some()),
        "properties" => want.as_object()?.iter().all(|(k, rule)| value.get(k).is_none_or(|v| fits(v, rule))),
        "anyOf" => want.as_array()?.iter().any(|rule| fits(value, rule)),
        "not" => !fits(value, want),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(change: Value) -> Value {
        let mut e = json!({"id": 1, "title": "Credits Roll", "description": "Beat the game", "event": "beat_final_boss"});
        for (k, v) in change.as_object().unwrap() {
            e[k] = v.clone();
        }
        e
    }

    fn without(key: &str) -> Value {
        let mut e = entry(json!({}));
        e.as_object_mut().unwrap().remove(key);
        e
    }

    fn checked(list: Value, console: &str) -> Checked {
        check(&json!({ "achievements": list }), console)
    }

    fn wrong(list: Value, console: &str) -> String {
        checked(list, console).wrong.join(" ")
    }

    fn board(change: Value) -> Value {
        let mut b = json!({"id": 1, "title": "Fastest Run", "format": "millisecs"});
        for (k, v) in change.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    }

    fn boards_checked(boards: Value, console: &str) -> Checked {
        let first = if console == "x360" { X360_ADDED_FROM } else { 1 };
        check(&json!({ "achievements": [entry(json!({"id": first}))], "leaderboards": boards }), console)
    }

    fn boards_wrong(boards: Value, console: &str) -> String {
        boards_checked(boards, console).wrong.join(" ")
    }

    #[test]
    fn the_schemas_own_examples_are_right() {
        let example = json!({ "achievements": rules(&ACHIEVEMENTS)["examples"][0], "leaderboards": rules(&LEADERBOARDS)["examples"][0] });
        assert_eq!(check(&example, "n64"), Checked::default());
    }

    #[test]
    fn every_field_of_a_leaderboard_together_is_right() {
        let full = board(json!({"description": "Any route", "lower_is_better": false, "mem": "STA:0xH1=1::CAN:0xH2=1::SUB:0xH3=1::VAL:0xH4"}));
        assert_eq!(boards_checked(json!([full]), "n64"), Checked::default());
    }

    #[test]
    fn leaderboards_without_achievements_are_wrong() {
        let alone = json!({ "leaderboards": [board(json!({}))] });
        assert_eq!(check(&alone, "").wrong, ["\"leaderboards\" needs \"achievements\" beside it, in the same place."]);
    }

    #[test]
    fn leaderboards_that_arent_a_filled_list_are_wrong() {
        assert_eq!(boards_wrong(json!("oops"), ""), "\"leaderboards\" has to be a list, in [ ].");
        assert_eq!(boards_wrong(json!([]), ""), "\"leaderboards\" is empty. Leave it out when the game has no leaderboards.");
    }

    #[test]
    fn more_leaderboards_than_a_list_can_have_is_wrong() {
        let list: Vec<Value> = (1..=101).map(|id| board(json!({"id": id}))).collect();
        assert_eq!(boards_wrong(json!(list), ""), "\"leaderboards\" has 101 leaderboards, and 100 is the most.");
    }

    #[test]
    fn a_leaderboards_missing_field_is_named_with_its_number() {
        assert_eq!(boards_wrong(json!([{"id": 4, "title": "Fastest Run"}]), ""), "Leaderboard #4 needs \"format\".");
        assert_eq!(boards_wrong(json!([{"title": "Fastest Run", "format": "score"}]), ""), "Leaderboard 1 in the list needs \"id\".");
    }

    #[test]
    fn each_field_of_a_leaderboard_goes_by_the_schemas_rule() {
        let bad = [
            ("id", json!(0)),
            ("title", json!(" ")),
            ("title", json!("x".repeat(81))),
            ("description", json!("x".repeat(241))),
            ("format", json!("laps")),
            ("lower_is_better", json!("yes")),
            ("mem", json!("x".repeat(4001))),
        ];
        for (key, value) in bad {
            let said = boards_wrong(json!([board(json!({key: value}))]), "");
            assert!(said.starts_with(&format!("Leaderboard #{}: \"{key}\" doesn't fit. ", if key == "id" { 0 } else { 1 })), "{key}: {said}");
        }
    }

    #[test]
    fn a_leaderboards_number_used_twice_is_wrong() {
        assert!(boards_wrong(json!([board(json!({})), board(json!({}))]), "").contains("Leaderboard #1 is used twice"));
    }

    #[test]
    fn a_leaderboard_can_have_the_number_of_an_achievement() {
        assert_eq!(boards_wrong(json!([board(json!({"id": 1}))]), ""), "");
    }

    #[test]
    fn on_xbox_360_a_leaderboard_starts_at_1_and_has_no_memory_rule() {
        assert_eq!(boards_wrong(json!([board(json!({}))]), "x360"), "");
        assert!(boards_wrong(json!([board(json!({"mem": "STA:1"}))]), "x360").contains("take \"mem\" out"));
    }

    #[test]
    fn on_dreamcast_a_leaderboards_memory_rule_is_refused() {
        assert!(boards_wrong(json!([board(json!({"mem": "STA:1"}))]), "dc").contains("Dreamcast"));
    }

    #[test]
    fn a_leaderboards_number_and_texts_have_the_limits_of_an_achievements() {
        let limits = |kind: &Kind| {
            let fields = &rules(kind)["items"]["properties"];
            [&fields["id"]["maximum"], &fields["title"]["maxLength"], &fields["description"]["maxLength"]].map(Value::as_u64)
        };
        assert_eq!(limits(&LEADERBOARDS), limits(&ACHIEVEMENTS));
        let rule = |kind: &Kind, key: &str| rules(kind)["items"]["properties"][key]["maxLength"].as_u64();
        assert_eq!(rule(&LEADERBOARDS, "mem"), rule(&ACHIEVEMENTS, "trigger"));
    }

    #[test]
    fn every_field_together_is_right() {
        let full = entry(json!({"trigger": "0xH0100=2", "points": 25, "type": "missable", "bonus": true, "icon": "trophy:blue"}));
        assert_eq!(checked(json!([full]), ""), Checked::default());
    }

    #[test]
    fn something_else_than_a_list_is_wrong() {
        assert!(wrong(json!("oops"), "").contains("has to be a list"));
    }

    #[test]
    fn an_empty_list_is_wrong() {
        assert!(wrong(json!([]), "").contains("It is empty"));
    }

    #[test]
    fn more_achievements_than_a_list_can_have_is_wrong() {
        let list: Vec<Value> = (1..=301).map(|id| entry(json!({"id": id}))).collect();
        assert_eq!(wrong(json!(list), ""), "It has 301 achievements, and 300 is the most.");
    }

    #[test]
    fn an_entry_that_isnt_an_object_is_wrong() {
        assert!(wrong(json!([7]), "").contains("Achievement 1 in the list has to be an object"));
    }

    #[test]
    fn a_missing_field_is_named_with_its_number() {
        assert_eq!(wrong(json!([without("title")]), ""), "#1 needs \"title\".");
        assert_eq!(wrong(json!([without("description")]), ""), "#1 needs \"description\".");
        assert_eq!(wrong(json!([without("id")]), ""), "Achievement 1 in the list needs \"id\".");
    }

    #[test]
    fn an_achievement_nothing_unlocks_is_wrong() {
        assert!(wrong(json!([without("event")]), "").contains("needs \"event\" or \"trigger\""));
    }

    #[test]
    fn each_fields_rule_is_the_schemas() {
        let bad = [
            ("id", json!(0)),
            ("id", json!("1")),
            ("id", json!(2_147_483_648_u64)),
            ("title", json!("  ")),
            ("title", json!("x".repeat(81))),
            ("description", json!("x".repeat(241))),
            ("event", json!("beat boss")),
            ("event", json!("x".repeat(81))),
            ("trigger", json!("x".repeat(4001))),
            ("points", json!(7)),
            ("type", json!("story")),
            ("bonus", json!("yes")),
            ("icon", json!("/media/ach/mine.png")),
        ];
        for (key, value) in bad {
            let said = wrong(json!([entry(json!({key: value}))]), "");
            assert!(said.contains(&format!("\"{key}\" doesn't fit. ")), "{key}: {said}");
        }
    }

    #[test]
    fn a_wrong_field_says_what_it_has_to_be() {
        assert_eq!(wrong(json!([entry(json!({"points": 7}))]), ""), "#1: \"points\" doesn't fit. What it's worth: 5, 10, 25 or 50.");
    }

    #[test]
    fn letters_are_counted_not_bytes() {
        assert_eq!(wrong(json!([entry(json!({"title": "é".repeat(80)}))]), ""), "");
    }

    #[test]
    fn a_number_used_twice_is_wrong() {
        assert!(wrong(json!([entry(json!({})), entry(json!({}))]), "").contains("#1 is used twice"));
    }

    #[test]
    fn a_win_cant_be_a_bonus() {
        assert!(wrong(json!([entry(json!({"type": "win", "bonus": true}))]), "").contains("can't be a bonus"));
        assert_eq!(wrong(json!([entry(json!({"type": "win", "bonus": false}))]), ""), "");
    }

    #[test]
    fn a_field_the_format_doesnt_have_is_only_skipped() {
        let c = checked(json!([entry(json!({"secret": true}))]), "");
        assert_eq!(c, Checked { wrong: vec![], skipped: vec!["\"secret\" in #1".into()] });
    }

    #[test]
    fn on_xbox_360_a_low_number_is_refused_with_the_right_one() {
        assert!(wrong(json!([entry(json!({"id": 3}))]), "x360").starts_with("#3: use 100003 instead."));
        assert_eq!(wrong(json!([entry(json!({"id": 100_001}))]), "x360"), "");
    }

    #[test]
    fn the_schema_and_the_guide_name_the_first_xbox_360_number() {
        let first = X360_ADDED_FROM.to_string();
        assert!(rules(&ACHIEVEMENTS)["items"]["properties"]["id"]["description"].as_str().unwrap().contains(&first));
        assert!(include_str!("../../docs/DEVELOPERS.md").contains(&first));
    }

    #[test]
    fn on_xbox_360_a_memory_rule_is_refused() {
        let said = wrong(json!([entry(json!({"id": 100_001, "trigger": "0xH0100=2"}))]), "x360");
        assert!(said.contains("unlock by \"event\" only"), "{said}");
    }

    #[test]
    fn on_dreamcast_a_memory_rule_is_refused() {
        assert!(wrong(json!([entry(json!({"trigger": "0xH0100=2"}))]), "dc").contains("Dreamcast"));
    }

    #[test]
    fn the_check_knows_every_keyword_the_sections_rules_use() {
        let words_only = ["description", "default"];
        let [items, boards] = [&ACHIEVEMENTS, &LEADERBOARDS].map(|kind| &rules(kind)["items"]);
        let fields = [items, boards].into_iter().flat_map(|i| i["properties"].as_object().unwrap().values());
        for keyword in fields.flat_map(|rule| rule.as_object().unwrap().iter()).filter(|(k, _)| !words_only.contains(&k.as_str())) {
            let sample = if ["minimum", "maximum"].contains(&keyword.0.as_str()) { json!(1) } else { json!("x") };
            assert!(keyword_fits(&sample, keyword.0, keyword.1).is_some(), "{} isn't checked", keyword.0);
        }
        let entry_keywords: Vec<&String> = items.as_object().unwrap().keys().collect();
        assert_eq!(entry_keywords, ["additionalProperties", "anyOf", "not", "properties", "required", "type"]);
        assert!(boards.as_object().unwrap().keys().all(|k| entry_keywords.contains(&k)));
    }
}
