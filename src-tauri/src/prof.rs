//! Gamer profiles, as the website has them (recompstore.com/api/profile.php): a player's card with
//! their level, ring, title, calling card and numbers, and the players' leaderboard.
//!
//! The website decides all of it (levels, rewards, what a player wears). The launcher only asks and
//! shows the answer, and keeps the last answer in the app's data folder (profile/) so a card still
//! shows when the website can't be reached.

use crate::{App, Error};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

type Res<T> = Result<T, Error>;

const API: &str = "https://recompstore.com/api/profile.php";

/// A player's name as the website writes them: 3 to 20 letters, digits or underscores.
fn name_ok(name: &str) -> bool {
    (3..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Where a player's last card is kept. Names differ only by case on the website, so one file each.
fn card_file(dir: &Path, name: &str) -> PathBuf {
    dir.join("profile").join(format!("card-{}.json", name.to_ascii_lowercase()))
}

/// What the launcher shows for one answer to "this player's card":
/// - the website's card: shown, and kept for later;
/// - the website's own no (no such player, a hidden profile, or profiles switched off): no card,
///   and the kept one is forgotten, so a hidden profile doesn't keep showing from this PC;
/// - anything else (offline, a busy website, a page from something in between): the kept card.
#[derive(Debug, PartialEq)]
enum Answer {
    Card(Value),
    None,
    Later,
}

fn answer_of(got: Option<(u16, Value)>) -> Answer {
    match got {
        Some((200, v)) if v.get("card").map(Value::is_object).unwrap_or(false) => Answer::Card(v["card"].clone()),
        Some((404, v)) if v.get("error").and_then(Value::as_str).is_some() => Answer::None,
        _ => Answer::Later,
    }
}

/// The answer's place in the app's data folder, and what goes back to the window.
fn settle(dir: &Path, name: &str, answer: Answer) -> Value {
    let file = card_file(dir, name);
    match answer {
        Answer::Card(card) => {
            let _ = std::fs::create_dir_all(dir.join("profile"));
            let _ = std::fs::write(&file, card.to_string());
            json!({"card": card})
        }
        Answer::None => {
            let _ = std::fs::remove_file(&file);
            json!({"card": null})
        }
        Answer::Later => {
            let old = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object);
            json!({"card": old, "offline": true})
        }
    }
}

/// Asks the website's open profile pages (no account needed): the answer's code and what it said,
/// or None when it couldn't be reached at all.
async fn ask(app: &AppHandle, query: &[(&str, &str)]) -> Option<(u16, Value)> {
    let st = app.state::<App>();
    let req = st.http.get(API).query(query).timeout(Duration::from_secs(15));
    // recompstore.com, with its name hidden when the network blocks it by name (ech.rs).
    let r = crate::ech::send(req).await.ok()?;
    let code = r.status().as_u16();
    Some((code, r.json::<Value>().await.unwrap_or(Value::Null)))
}

/// A player's card (a=card): {card} as the website gives it, {card: null} when there's none to
/// show, or the card kept from last time with offline: true. Anyone's card can be asked for; the
/// website answers the same for everyone and keeps its answer a minute.
#[tauri::command]
pub async fn prof_card(app: AppHandle, name: String) -> Res<Value> {
    if !name_ok(&name) {
        return Ok(json!({"card": null}));
    }
    let got = ask(&app, &[("a", "card"), ("name", name.as_str())]).await;
    Ok(settle(&app.state::<App>().dir, &name, answer_of(got)))
}

/// Where a leaderboard is for: everyone, one region ("eu") or one country ("ES"). Anything that
/// isn't a region's or a country's two letters means everyone.
fn place_of(region: &str, country: &str) -> (String, String) {
    let two = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_alphabetic());
    if two(country) {
        (String::new(), country.to_ascii_uppercase())
    } else if two(region) {
        (region.to_ascii_lowercase(), String::new())
    } else {
        (String::new(), String::new())
    }
}

/// What the window gets for a leaderboard answer:
/// - the website's board: {board, total};
/// - the website's own no (profiles are switched off): {off: true}, and the window shows the
///   leaderboard from before profiles;
/// - anything else: {error: true}, and the window offers to try again.
fn board_of(got: Option<(u16, Value)>) -> Value {
    match got {
        Some((200, v)) if v.get("board").map(Value::is_array).unwrap_or(false) => {
            let rows = v["board"].as_array().map(Vec::len).unwrap_or(0) as u64;
            json!({"board": v["board"], "total": v.get("total").and_then(Value::as_u64).unwrap_or(0).max(rows)})
        }
        Some((404, v)) if v.get("error").and_then(Value::as_str).is_some() => json!({"off": true}),
        _ => json!({"error": true}),
    }
}

/// The players' leaderboard (a=board), by points or by score, for everyone or one place. The
/// website keeps each board's answer a little while, the same for everyone.
#[tauri::command]
pub async fn prof_board(app: AppHandle, by: String, region: String, country: String) -> Res<Value> {
    let by = if by == "score" { "score" } else { "points" };
    let (region, country) = place_of(&region, &country);
    let mut query = vec![("a", "board"), ("by", by)];
    if !country.is_empty() {
        query.push(("country", country.as_str()));
    } else if !region.is_empty() {
        query.push(("region", region.as_str()));
    }
    Ok(board_of(ask(&app, &query).await))
}

/// The regions and countries a leaderboard can be for, as the website names them. An answer that
/// isn't the list (offline, profiles off) is an empty list: the leaderboard is then worldwide only.
fn places_of(got: Option<(u16, Value)>) -> Value {
    match got {
        Some((200, v)) if v.get("regions").map(Value::is_object).unwrap_or(false) && v.get("countries").map(Value::is_array).unwrap_or(false) => {
            json!({"regions": v["regions"], "countries": v["countries"]})
        }
        _ => json!({"regions": {}, "countries": []}),
    }
}

#[tauri::command]
pub async fn prof_places(app: AppHandle) -> Res<Value> {
    Ok(places_of(ask(&app, &[("a", "places")]).await))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_players_name_is_asked_for() {
        assert!(name_ok("ruben"));
        assert!(name_ok("Player_01"));
        assert!(name_ok("abc"));
        assert!(!name_ok("ab"));
        assert!(!name_ok("a_name_that_is_far_too_long"));
        assert!(!name_ok("../store"));
        assert!(!name_ok("a b c"));
        assert!(!name_ok("naïve"));
    }

    #[test]
    fn only_the_websites_own_no_means_there_is_no_card() {
        let card = json!({"user": {"username": "ruben"}, "level": {"level": 12}});
        assert_eq!(answer_of(Some((200, json!({"ok": true, "card": card})))), Answer::Card(card));
        assert_eq!(answer_of(Some((404, json!({"ok": false, "error": "There's no player by that name."})))), Answer::None);
        // A page from something in between, a busy website, an answer with no card in it, or no
        // network at all: the card from last time stays.
        assert_eq!(answer_of(Some((404, Value::Null))), Answer::Later);
        assert_eq!(answer_of(Some((500, json!({"error": "x"})))), Answer::Later);
        assert_eq!(answer_of(Some((200, json!({"ok": true})))), Answer::Later);
        assert_eq!(answer_of(Some((200, Value::Null))), Answer::Later);
        assert_eq!(answer_of(None), Answer::Later);
    }

    #[test]
    fn a_card_is_kept_for_offline_and_forgotten_when_the_profile_is_hidden() {
        let dir = std::env::temp_dir().join(format!("rl-prof-{}-{}", std::process::id(), crate::library::now()));
        let card = json!({"user": {"username": "Ruben"}, "level": {"level": 12}});

        // Nothing kept yet and the website can't be reached: no card, and it says it's offline.
        assert_eq!(settle(&dir, "Ruben", Answer::Later), json!({"card": null, "offline": true}));
        // The website's card is shown and kept.
        assert_eq!(settle(&dir, "Ruben", Answer::Card(card.clone())), json!({"card": card}));
        // Offline later, under whatever case the name is typed in: the kept card.
        assert_eq!(settle(&dir, "ruben", Answer::Later), json!({"card": card, "offline": true}));
        // Another player's card isn't mixed up with it.
        assert_eq!(settle(&dir, "someone", Answer::Later), json!({"card": null, "offline": true}));
        // The profile was hidden: gone from this PC too.
        assert_eq!(settle(&dir, "Ruben", Answer::None), json!({"card": null}));
        assert_eq!(settle(&dir, "Ruben", Answer::Later), json!({"card": null, "offline": true}));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_leaderboard_is_for_everyone_a_region_or_a_country() {
        assert_eq!(place_of("", ""), (String::new(), String::new()));
        assert_eq!(place_of("EU", ""), ("eu".to_string(), String::new()));
        assert_eq!(place_of("", "es"), (String::new(), "ES".to_string()));
        // A country wins over a region; anything that isn't two letters is nowhere.
        assert_eq!(place_of("eu", "ES"), (String::new(), "ES".to_string()));
        assert_eq!(place_of("europe", "E1"), (String::new(), String::new()));
        assert_eq!(place_of("e&", "../"), (String::new(), String::new()));
    }

    #[test]
    fn a_board_is_shown_switched_off_or_asked_for_again() {
        let rows = json!([{"rank": 1, "username": "ruben", "points": 9170}]);
        assert_eq!(board_of(Some((200, json!({"ok": true, "board": rows, "total": 1240})))), json!({"board": rows, "total": 1240}));
        // The count is never under the rows that came.
        assert_eq!(board_of(Some((200, json!({"ok": true, "board": rows})))), json!({"board": rows, "total": 1}));
        // An empty board is still a board.
        assert_eq!(board_of(Some((200, json!({"ok": true, "board": [], "total": 0})))), json!({"board": [], "total": 0}));
        // Profiles switched off on the website.
        assert_eq!(board_of(Some((404, json!({"ok": false, "error": "Profiles are off."})))), json!({"off": true}));
        // A busy website, a page from something in between, or no network.
        assert_eq!(board_of(Some((500, json!({"error": "x"})))), json!({"error": true}));
        assert_eq!(board_of(Some((404, Value::Null))), json!({"error": true}));
        assert_eq!(board_of(Some((200, json!({"ok": true})))), json!({"error": true}));
        assert_eq!(board_of(None), json!({"error": true}));
    }

    #[test]
    fn places_are_the_websites_list_or_none() {
        let regions = json!({"eu": "Europe"});
        let countries = json!([{"code": "ES", "name": "Spain", "region": "eu"}]);
        assert_eq!(places_of(Some((200, json!({"ok": true, "regions": regions, "countries": countries})))), json!({"regions": regions, "countries": countries}));
        let none = json!({"regions": {}, "countries": []});
        assert_eq!(places_of(Some((404, json!({"error": "x"})))), none);
        assert_eq!(places_of(Some((200, json!({"regions": []})))), none);
        assert_eq!(places_of(None), none);
    }
}
