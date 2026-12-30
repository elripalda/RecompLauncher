//! What a plugin's game is, asked of a website (and a picture server) made for the test.

use super::*;
use crate::library::{Installed, Library};
use crate::plugin_games::AddedBy;
use serde_json::json;
use std::io::{Read as _, Write as _};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

const JPG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6, 7, 8];

/// Answers the question with `answer` and anything else with `picture` (but never /gone.jpg), and
/// keeps what was asked.
struct Site {
    from: Sources,
    asked: Arc<Mutex<Vec<String>>>,
}

fn site(answer: Value, picture: &'static [u8]) -> Site {
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", server.local_addr().unwrap());
    let answer = answer.to_string().replace("PICTURES", &at);
    let asked = Arc::new(Mutex::new(vec![]));
    let seen = asked.clone();
    std::thread::spawn(move || {
        for stream in server.incoming() {
            let mut stream = stream.unwrap();
            let mut request = [0; 4096];
            let n = stream.read(&mut request).unwrap_or(0);
            let path = String::from_utf8_lossy(&request[..n]).split(' ').nth(1).unwrap_or("").to_string();
            let body: &[u8] = match path.as_str() {
                "/gone.jpg" => b"<html>not found</html>",
                p if p.starts_with("/api/") => answer.as_bytes(),
                _ => picture,
            };
            seen.lock().unwrap().push(path);
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(body));
        }
    });
    Site { from: Sources { site: at.clone(), pictures: format!("{at}/") }, asked }
}

fn found(consoles: Value) -> Value {
    json!({ "ok": true, "src": "igdb", "games": [{ "id": "1020", "src": "igdb", "name": "Marble Harbor", "year": "2003", "cover": "PICTURES/t_cover_big/co1.jpg", "consoles": consoles, "summary": "Boats and marbles." }] })
}

struct Fixture(App);

impl Fixture {
    /// A launcher with one plugin's game, still to be asked about.
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-plugin-info-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f = Self(crate::tests::app_in(&dir, Library::default()));
        f.add("own-marble", AddedBy { igdb: Some(1020), ..Default::default() });
        f
    }

    fn add(&self, id: &str, added_by: AddedBy) {
        let g = Installed { id: id.into(), name: "SLUS-1".into(), added_by: Some(added_by), ..Default::default() };
        self.0.lib.lock().unwrap().installed.insert(id.into(), g);
    }

    /// A round over every game still waiting, as at the launcher's start.
    async fn fill_in(&self, site: &Site) {
        ask_each(&self.0, &waiting(&self.0), &site.from, |_| {}).await;
    }

    fn game(&self) -> Installed {
        self.0.lib.lock().unwrap().installed["own-marble"].clone()
    }

    fn info(&self) -> Info {
        self.game().added_by.unwrap().info.unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0.dir);
    }
}

#[tokio::test]
async fn a_game_gets_its_name_info_and_cover() {
    let (f, s) = (Fixture::new("all"), site(found(json!(["ps2"])), JPG));
    f.fill_in(&s).await;
    let info = Info { summary: "Boats and marbles.".into(), released: "2003".into(), origin: "ps2".into(), url: "https://www.igdb.com/g/sc".into(), cover: String::new() };
    assert_eq!((f.game().name.as_str(), f.info()), ("Marble Harbor", info));
    assert_eq!(std::fs::read(f.game().cover_file.unwrap()).unwrap(), JPG);
    assert_eq!(*s.asked.lock().unwrap(), ["/api/gamepick.php?a=search&src=igdb&q=igdb.com/g/sc", "/t_cover_big_2x/co1.jpg"]);
}

#[tokio::test]
async fn it_is_asked_about_only_once() {
    let (f, s) = (Fixture::new("once"), site(found(json!([])), JPG));
    f.fill_in(&s).await;
    assert!(waiting(&f.0).is_empty());
    f.fill_in(&s).await;
    assert_eq!(s.asked.lock().unwrap().len(), 2, "the question and the cover, once each");
}

#[tokio::test]
async fn two_rounds_at_once_ask_about_it_once() {
    let (f, s) = (Fixture::new("twice"), site(found(json!([])), JPG));
    tokio::join!(f.fill_in(&s), f.fill_in(&s));
    assert_eq!(s.asked.lock().unwrap().len(), 2, "the question and the cover, once each");
}

#[tokio::test]
async fn a_cover_the_player_picked_stays() {
    let (f, s) = (Fixture::new("picked"), site(found(json!([])), JPG));
    let own = PathBuf::from("/covers/mine.png");
    f.0.lib.lock().unwrap().installed.get_mut("own-marble").unwrap().cover_file = Some(own.clone());
    f.fill_in(&s).await;
    assert_eq!(f.game().cover_file, Some(own));
    assert_eq!(s.asked.lock().unwrap().len(), 1, "the other cover isn't even loaded");
}

#[tokio::test]
async fn a_cover_the_player_took_off_stays_off() {
    let (f, s) = (Fixture::new("off"), site(found(json!([])), JPG));
    f.fill_in(&s).await;
    f.0.lib.lock().unwrap().installed.get_mut("own-marble").unwrap().cover_file = None;
    f.fill_in(&s).await;
    assert_eq!(f.game().cover_file, None);
}

#[tokio::test]
async fn try_later_leaves_the_game_as_it_is_and_the_next_start_asks_again() {
    let f = Fixture::new("later");
    let busy = site(json!({ "ok": false, "error": "That's a lot of searches." }), JPG);
    f.fill_in(&busy).await;
    assert_eq!((f.game().name.as_str(), f.game().cover_file), ("SLUS-1", None));
    assert_eq!(waiting(&f.0), ["own-marble"]);
    f.fill_in(&site(found(json!([])), JPG)).await;
    assert_eq!(f.game().name, "Marble Harbor");
}

#[tokio::test]
async fn a_cover_that_didnt_come_is_asked_for_again_without_the_question() {
    let f = Fixture::new("no-cover");
    let s = site(found(json!([])), b"<html>busy</html>");
    f.fill_in(&s).await;
    assert_eq!((f.game().name.as_str(), waiting(&f.0).len()), ("Marble Harbor", 1));
    f.fill_in(&s).await;
    let questions = s.asked.lock().unwrap().iter().filter(|p| p.starts_with("/api/")).count();
    assert_eq!(questions, 1);
}

#[tokio::test]
async fn a_cover_that_never_comes_holds_up_no_other_game() {
    let (f, s) = (Fixture::new("gone"), site(found(json!([])), JPG));
    let gone = Info { cover: format!("{}/gone.jpg", s.from.site), ..Default::default() };
    f.add("own-first", AddedBy { info: Some(gone), ..Default::default() });
    assert_eq!(waiting(&f.0), ["own-first", "own-marble"]);
    f.fill_in(&s).await;
    assert_eq!((f.game().name.as_str(), f.game().cover_file.is_some()), ("Marble Harbor", true));
    assert_eq!(waiting(&f.0), ["own-first"]);
}

#[tokio::test]
async fn a_website_that_cant_answer_is_asked_once_a_round() {
    let (f, busy) = (Fixture::new("round"), site(json!({ "ok": false }), JPG));
    f.add("own-second", AddedBy { igdb: Some(563), ..Default::default() });
    f.fill_in(&busy).await;
    assert_eq!((busy.asked.lock().unwrap().len(), waiting(&f.0).len()), (1, 2));
}

#[tokio::test]
async fn a_number_igdb_doesnt_have_isnt_asked_about_again() {
    let (f, s) = (Fixture::new("unknown"), site(json!({ "ok": true, "src": "igdb", "games": [] }), JPG));
    f.fill_in(&s).await;
    assert!(waiting(&f.0).is_empty());
    assert_eq!(f.game().name, "SLUS-1");
}

#[tokio::test]
async fn another_databases_answer_isnt_taken() {
    let (f, mut answer) = (Fixture::new("other"), found(json!([])));
    answer["src"] = json!("launchbox");
    f.fill_in(&site(answer, JPG)).await;
    assert_eq!(waiting(&f.0), ["own-marble"]);
    assert_eq!(f.game().name, "SLUS-1");
}

#[tokio::test]
async fn a_cover_from_anywhere_else_isnt_loaded() {
    let (f, mut answer) = (Fixture::new("elsewhere"), found(json!([])));
    answer["games"][0]["cover"] = json!("https://example.com/cover.jpg");
    let s = site(answer, JPG);
    f.fill_in(&s).await;
    assert_eq!((f.game().cover_file, s.asked.lock().unwrap().len()), (None, 1));
}

#[tokio::test]
async fn a_game_on_more_consoles_names_none() {
    let (f, s) = (Fixture::new("consoles"), site(found(json!(["ps2", "gc"])), JPG));
    f.fill_in(&s).await;
    assert_eq!(f.info().origin, "");
}

#[test]
fn igdbs_short_links() {
    assert_eq!((base36(1020), base36(563), base36(36)), ("sc".to_string(), "fn".to_string(), "10".to_string()));
}
