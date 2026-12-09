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

/// The signed-in player's own card (a=mycard, with this PC's sign-in): the same card, and theirs
/// even while their profile is private, when everyone else gets "This profile is private." Signed
/// out, or a website without a=mycard yet, it asks the open a=card as before.
#[tauri::command]
pub async fn prof_my_card(app: AppHandle, name: String) -> Res<Value> {
    if !name_ok(&name) {
        return Ok(json!({"card": null}));
    }
    if let Ok(got) = ask_mine(&app, "mycard", None).await {
        if let Answer::Card(card) = answer_of(got.clone()) {
            if mine_is(&card, &name) {
                return Ok(settle_mine(&app.state::<App>().dir, &name, card));
            }
        }
    }
    prof_card(app, name).await
}

/// The owner's own card from a=mycard. A private one is theirs alone: it goes back to the window but
/// is never kept in profile/, where the open a=card's offline fallback would show it to whoever uses
/// this PC next (signed out or as someone else). The public card kept from before they went private
/// is forgotten too, so it isn't shown offline either. A public one is kept as a=card would keep it.
fn settle_mine(dir: &Path, name: &str, card: Value) -> Value {
    if card_private(&card) {
        let _ = std::fs::remove_file(card_file(dir, name));
        return json!({"card": card});
    }
    settle(dir, name, Answer::Card(card))
}

/// A card the website marks private (only its owner gets it, through a=mycard).
fn card_private(card: &Value) -> bool {
    card.get("private").and_then(Value::as_bool).unwrap_or(false)
}

/// A card a=mycard gave is this player's: its name is theirs (the account may have changed since).
fn mine_is(card: &Value, name: &str) -> bool {
    card.pointer("/user/username").and_then(Value::as_str).map(|u| u.eq_ignore_ascii_case(name)).unwrap_or(false)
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

/// What a signed-in player can change about their own profile from the launcher, by the website's
/// name for it: what they wear, their Trophy Showcase, the badges shown first, their country and
/// links, "I've seen my new rewards", a new username (the website allows one every 45 days) and
/// taking their picture off. Anything else isn't sent.
fn change_ok(what: &str) -> bool {
    matches!(what, "equip" | "showcase" | "badges" | "about" | "seen" | "name" | "picture-off")
}

/// The largest picture the website takes.
const PICTURE_MAX: usize = 5 * 1024 * 1024;

/// Whether these bytes are a picture the website takes: a PNG, JPG or WebP under 5 MB. The website
/// checks it again and makes its own copy; this saves sending what it would only refuse.
fn picture_ok(bytes: &[u8]) -> Result<(), &'static str> {
    let kind = bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(&[0xFF, 0xD8, 0xFF]) || (bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP");
    if !kind {
        return Err("Use a PNG, JPG or WebP image.");
    }
    if bytes.len() > PICTURE_MAX {
        return Err("Use a picture under 5 MB.");
    }
    Ok(())
}

/// A picture as the form the website's a=picture reads: one file, named "file".
fn picture_form(bytes: &[u8], boundary: &str) -> Vec<u8> {
    let mut out = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"picture\"\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
    out.extend(bytes);
    out.extend(format!("\r\n--{boundary}--\r\n").as_bytes());
    out
}

/// What the website said to a signed-in call: its answer, or its own words for why not (they are
/// written for the player: "Slow down a little."), or ours when it said nothing readable.
fn said(got: Option<(u16, Value)>, ours: &str) -> Res<Value> {
    match got {
        Some((code, v)) if code < 400 && v.is_object() => Ok(v),
        Some((_, v)) => Err(Error::Msg(v.get("error").and_then(Value::as_str).filter(|e| !e.trim().is_empty()).unwrap_or(ours).to_string())),
        None => Err(Error::Msg(ours.to_string())),
    }
}

/// A call as the signed-in player (this PC's sign-in goes with it): a read, or a change with its body.
async fn ask_mine(app: &AppHandle, a: &str, body: Option<Value>) -> Res<Option<(u16, Value)>> {
    let st = app.state::<App>();
    let token = crate::cloud::token(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let req = match body {
        Some(b) => st.http.post(API).query(&[("a", a)]).json(&b),
        None => st.http.get(API).query(&[("a", a)]),
    };
    let req = req.header("X-RL-Token", token).timeout(Duration::from_secs(20));
    let Ok(r) = crate::ech::send(req).await else { return Ok(None) };
    let code = r.status().as_u16();
    Ok(Some((code, r.json::<Value>().await.unwrap_or(Value::Null))))
}

const NO_ANSWER: &str = "Can't reach recomplauncher.com right now. Try again in a bit.";

/// Everything the signed-in player can wear or has yet to unlock, and what they wear now (a=locker).
#[tauri::command]
pub async fn prof_locker(app: AppHandle) -> Res<Value> {
    said(ask_mine(&app, "locker", None).await?, NO_ANSWER)
}

/// One change to the signed-in player's own profile (see change_ok). The website checks it (an item
/// that isn't theirs is refused there) and answers with how the profile now stands. The window asks
/// for their card again afterwards, which replaces the one kept for offline.
#[tauri::command]
pub async fn prof_change(app: AppHandle, what: String, body: Value) -> Res<Value> {
    if !change_ok(&what) || !body.is_object() {
        return Err(Error::Msg("That isn't something you can change.".into()));
    }
    said(ask_mine(&app, &what, Some(body)).await?, NO_ANSWER)
}

/// What a report of another player's profile sends (a=report): their name, one of the website's
/// reasons and an optional note, cut to the website's length. None when the name or the reason
/// isn't one the website takes, so nothing is sent for it.
fn report_body(name: &str, why: &str, note: &str) -> Option<Value> {
    if !name_ok(name) || !matches!(why, "name" | "picture" | "links" | "cheating" | "other") {
        return None;
    }
    let note: String = note.trim().chars().take(500).collect();
    Some(json!({"name": name, "why": why, "note": note}))
}

/// Reports another player's profile to the team, as the signed-in player. The website decides
/// whether it counts (one report per pair of players a week, a few a day) and never tells the
/// player reported who sent it.
#[tauri::command]
pub async fn prof_report(app: AppHandle, name: String, why: String, note: String) -> Res<Value> {
    let Some(body) = report_body(&name, &why, &note) else {
        return Err(Error::Msg("That report can't be sent.".into()));
    };
    said(ask_mine(&app, "report", Some(body)).await?, NO_ANSWER)
}

/// The signed-in player's own picture, chosen in the window and sent as base64 (a=picture). The
/// website answers with where its copy of it now is.
#[tauri::command]
pub async fn prof_picture(app: AppHandle, data: String) -> Res<Value> {
    use base64::Engine;
    // Base64 is a third longer than what it holds: anything past that is over the limit already.
    if data.len() > PICTURE_MAX / 3 * 4 + 8 {
        return Err(Error::Msg("Use a picture under 5 MB.".into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| Error::Msg("Use a PNG, JPG or WebP image.".into()))?;
    picture_ok(&bytes).map_err(|e| Error::Msg(e.into()))?;
    let st = app.state::<App>();
    let token = crate::cloud::token(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let boundary = format!("----RecompLauncher{}", (0..12).map(|_| format!("{:02x}", crate::usage::rand_byte())).collect::<String>());
    let req = st
        .http
        .post(API)
        .query(&[("a", "picture")])
        .header("X-RL-Token", token)
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(picture_form(&bytes, &boundary))
        .timeout(Duration::from_secs(60));
    let got = match crate::ech::send(req).await {
        Ok(r) => {
            let code = r.status().as_u16();
            Some((code, r.json::<Value>().await.unwrap_or(Value::Null)))
        }
        Err(_) => None,
    };
    said(got, NO_ANSWER)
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

    #[test]
    fn my_card_is_only_kept_when_it_is_mine() {
        let card = json!({"user": {"username": "RubenPlays"}, "private": true});
        assert!(mine_is(&card, "rubenplays"));
        assert!(!mine_is(&card, "someone_else"));
        assert!(!mine_is(&json!({"user": {}}), "RubenPlays"));
    }

    #[test]
    fn a_private_own_card_is_never_kept_for_the_open_offline_card() {
        let dir = std::env::temp_dir().join(format!("rl-prof-mine-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let private = json!({"user": {"username": "RubenPlays"}, "private": true});
        assert_eq!(settle_mine(&dir, "RubenPlays", private.clone())["card"], private);
        assert!(!card_file(&dir, "RubenPlays").exists(), "nothing on disk");
        assert_eq!(settle(&dir, "RubenPlays", Answer::Later)["card"], Value::Null, "offline, the open card has nothing to show");
        let public = json!({"user": {"username": "RubenPlays"}, "private": false});
        settle_mine(&dir, "RubenPlays", public.clone());
        assert_eq!(settle(&dir, "RubenPlays", Answer::Later)["card"], public, "a public card is kept as before");
        settle_mine(&dir, "RubenPlays", private.clone());
        assert!(!card_file(&dir, "RubenPlays").exists(), "going private forgets the public card kept before");
        assert_eq!(settle(&dir, "RubenPlays", Answer::Later)["card"], Value::Null, "so offline shows nothing");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_players_own_profile_changes_are_sent() {
        for what in ["equip", "showcase", "badges", "about", "seen", "name", "picture-off"] {
            assert!(change_ok(what), "{what}");
        }
        for what in ["report", "locker", "card", "grant", "", "equip&x=1", "../admin", "picture", "username", "password", "email"] {
            assert!(!change_ok(what), "{what}");
        }
    }

    #[test]
    fn the_websites_own_words_reach_the_player_and_ours_when_it_has_none() {
        let ours = "Try again in a bit.";
        let msg = |r: Res<Value>| match r {
            Err(Error::Msg(m)) => m,
            other => panic!("{other:?}"),
        };
        assert_eq!(said(Some((200, json!({"ok": true, "wearing": {}}))), ours).unwrap(), json!({"ok": true, "wearing": {}}));
        assert_eq!(msg(said(Some((422, json!({"ok": false, "error": "That one isn't yours yet."}))), ours)), "That one isn't yours yet.");
        assert_eq!(msg(said(Some((429, json!({"error": "Slow down a little."}))), ours)), "Slow down a little.");
        // A page from something in between, an empty reason, an answer that isn't one, or no network.
        assert_eq!(msg(said(Some((502, Value::Null)), ours)), ours);
        assert_eq!(msg(said(Some((500, json!({"error": " "}))), ours)), ours);
        assert_eq!(msg(said(Some((200, Value::Null)), ours)), ours);
        assert_eq!(msg(said(None, ours)), ours);
    }

    #[test]
    fn only_a_real_picture_under_the_limit_is_sent() {
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), &[0u8; 64]].concat();
        let webp = [b"RIFF".as_slice(), &[1, 2, 3, 4], b"WEBPVP8 ", &[0u8; 32]].concat();
        assert!(picture_ok(&png).is_ok());
        assert!(picture_ok(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 16]).is_ok());
        assert!(picture_ok(&webp).is_ok());
        for bad in [b"".as_slice(), b"GIF89a", b"<svg xmlns=", b"MZ\x90\x00", b"RIFF\x00\x00\x00\x00WAVEfmt ", b"\x89PNG"] {
            assert_eq!(picture_ok(bad), Err("Use a PNG, JPG or WebP image."), "{bad:?}");
        }
        let big = [b"\x89PNG\r\n\x1a\n".as_slice(), &vec![0u8; PICTURE_MAX]].concat();
        assert_eq!(picture_ok(&big), Err("Use a picture under 5 MB."));
    }

    #[test]
    fn a_picture_goes_as_one_file_in_a_form() {
        let form = picture_form(&[1, 2, 255, 0, 13, 10], "b0");
        let head = b"--b0\r\nContent-Disposition: form-data; name=\"file\"; filename=\"picture\"\r\nContent-Type: application/octet-stream\r\n\r\n";
        assert!(form.starts_with(head));
        assert_eq!(&form[head.len()..head.len() + 6], &[1, 2, 255, 0, 13, 10]);
        assert!(form.ends_with(b"\r\n--b0--\r\n"));
        assert_eq!(form.len(), head.len() + 6 + 10);
    }

    #[test]
    fn a_report_sends_the_name_the_reason_and_a_trimmed_note() {
        let body = report_body("Mila", "cheating", "  odd unlock times  ").unwrap();
        assert_eq!(body, json!({"name": "Mila", "why": "cheating", "note": "odd unlock times"}));
    }

    #[test]
    fn a_report_with_a_reason_the_website_doesnt_take_is_not_sent() {
        assert!(report_body("Mila", "rude", "").is_none());
        assert!(report_body("not a name!", "name", "").is_none());
    }

    #[test]
    fn a_long_report_note_is_cut_to_500_characters() {
        let body = report_body("Mila", "other", &"é".repeat(600)).unwrap();
        assert_eq!(body["note"].as_str().unwrap().chars().count(), 500);
    }
}
