//! `achievements` in a recomplauncher.json, checked for the developer who writes it (the Developer
//! tab). Only checked: a game's list always comes from the website, so the launcher never plays from
//! this section, and a mistake in it can't stop a game. That's also why it isn't a field of
//! `profile::Profile` or `games::Game`, where a wrong type would refuse the whole file.
//!
//! The rules for one achievement are read from the schema, so they're written in one place. Here is
//! only what a schema can't say: numbers used twice, and what a console asks for.

use crate::ach::X360_ADDED_FROM;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// What's said about one list.
#[derive(Debug, Default, PartialEq)]
pub struct Checked {
    /// With any of these the whole list isn't used.
    pub wrong: Vec<String>,
    /// Fields that aren't part of the format: skipped.
    pub skipped: Vec<String>,
}

fn rules() -> &'static Value {
    static RULES: OnceLock<Value> = OnceLock::new();
    RULES.get_or_init(|| {
        let schema: Value = serde_json::from_str(include_str!("../../docs/recomplauncher.schema.json")).unwrap_or_default();
        schema["definitions"]["achievements"].clone()
    })
}

/// Checks one game's list. `console` is empty when it isn't known.
pub fn check(list: &Value, console: &str) -> Checked {
    let mut found = Checked::default();
    let (rules, Some(entries)) = (rules(), list.as_array()) else {
        found.wrong.push("It has to be a list, in [ ].".into());
        return found;
    };
    let most = rules["maxItems"].as_u64().unwrap_or(u64::MAX);
    if entries.is_empty() {
        found.wrong.push("It's empty. Leave it out when the game has no achievements.".into());
    }
    if entries.len() as u64 > most {
        found.wrong.push(format!("It has {} achievements, and {most} is the most.", entries.len()));
    }
    let mut seen = BTreeSet::new();
    for (n, entry) in entries.iter().enumerate() {
        let id = entry["id"].as_u64();
        let name = id.map_or_else(|| format!("Achievement {} in the list", n + 1), |id| format!("#{id}"));
        check_entry(entry, &rules["items"], &name, &mut found);
        let Some(id) = id else { continue };
        if !seen.insert(id) {
            found.wrong.push(format!("{name} is used twice. Each achievement needs a number of its own."));
        }
        if console == "x360" {
            check_x360(entry, id, &name, &mut found);
        }
    }
    found.wrong.extend(crate::ach::memory_refused(&json!({"console": console, "achievements": list})));
    found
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
    if !fits(entry, &json!({"anyOf": rules["anyOf"]})) {
        found.wrong.push(format!("{name} needs \"event\" or \"trigger\", or nothing unlocks it."));
    }
    if !fits(entry, &json!({"not": rules["not"]})) {
        found.wrong.push(format!("{name}: a \"win\" can't be a bonus."));
    }
}

fn check_x360(entry: &Value, id: u64, name: &str, found: &mut Checked) {
    if id < X360_ADDED_FROM {
        let right = X360_ADDED_FROM + id.saturating_sub(1);
        found.wrong.push(format!("{name}: use {right} instead. On Xbox 360 the numbers below {X360_ADDED_FROM} are the game's own achievements."));
    }
    if entry.get("trigger").is_some() {
        found.wrong.push(format!("{name}: on Xbox 360 your own achievements unlock by \"event\" only, so take \"trigger\" out."));
    }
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

    fn wrong(list: Value, console: &str) -> String {
        check(&list, console).wrong.join(" ")
    }

    #[test]
    fn the_schemas_own_example_is_right() {
        assert_eq!(check(&rules()["examples"][0], "n64"), Checked::default());
    }

    #[test]
    fn every_field_together_is_right() {
        let full = entry(json!({"trigger": "0xH0100=2", "points": 25, "type": "missable", "bonus": true, "icon": "trophy:blue"}));
        assert_eq!(check(&json!([full]), ""), Checked::default());
    }

    #[test]
    fn something_else_than_a_list_is_wrong() {
        assert!(wrong(json!("oops"), "").contains("has to be a list"));
    }

    #[test]
    fn an_empty_list_is_wrong() {
        assert!(wrong(json!([]), "").contains("It's empty"));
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
            ("id", json!(u64::from(u32::MAX) + 1)),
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
        let c = check(&json!([entry(json!({"secret": true}))]), "");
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
        assert!(rules()["items"]["properties"]["id"]["description"].as_str().unwrap().contains(&first));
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
        let items = &rules()["items"];
        let fields = items["properties"].as_object().unwrap().values();
        for keyword in fields.flat_map(|rule| rule.as_object().unwrap().iter()).filter(|(k, _)| !words_only.contains(&k.as_str())) {
            let sample = if ["minimum", "maximum"].contains(&keyword.0.as_str()) { json!(1) } else { json!("x") };
            assert!(keyword_fits(&sample, keyword.0, keyword.1).is_some(), "{} isn't checked", keyword.0);
        }
        let entry_keywords: Vec<&String> = items.as_object().unwrap().keys().collect();
        assert_eq!(entry_keywords, ["additionalProperties", "anyOf", "not", "properties", "required", "type"]);
    }
}
