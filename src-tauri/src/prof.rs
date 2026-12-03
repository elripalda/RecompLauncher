//! Gamer profiles, as the website has them (recompstore.com/api/profile.php): a player's card with
//! their level, ring, title, calling card and numbers.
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

/// A player's card (a=card): {card} as the website gives it, {card: null} when there's none to
/// show, or the card kept from last time with offline: true. Anyone's card can be asked for; the
/// website answers the same for everyone and keeps its answer a minute.
#[tauri::command]
pub async fn prof_card(app: AppHandle, name: String) -> Res<Value> {
    if !name_ok(&name) {
        return Ok(json!({"card": null}));
    }
    let st = app.state::<App>();
    let req = st.http.get(API).query(&[("a", "card"), ("name", name.as_str())]).timeout(Duration::from_secs(15));
    // recompstore.com, with its name hidden when the network blocks it by name (ech.rs).
    let got = match crate::ech::send(req).await {
        Ok(r) => {
            let code = r.status().as_u16();
            Some((code, r.json::<Value>().await.unwrap_or(Value::Null)))
        }
        Err(_) => None,
    };
    Ok(settle(&st.dir, &name, answer_of(got)))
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
}
