//! Update checks use a local site and disposable cache, without an installed game.

use super::*;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::AtomicUsize;
use std::time::Duration;

const CHILD: &str = "RL_TEST_UPDATE_CATALOG";
const REPO: &str = "sourceforge:approval-probe";

// A standalone build made from a source folder on a drive that can go away.
fn built_game(name: &str, keeps_copy: bool) -> (PathBuf, App) {
    let dir = std::env::temp_dir().join(format!("rl-auto-update-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let path = dir.join("game");
    std::fs::create_dir_all(path.join("build")).unwrap();
    std::fs::write(path.join("build/game"), b"built").unwrap();
    let file = json!({
        "format": 1,
        "inputs": [{ "id": "base", "role": "game", "label": "Copy", "formats": [{ "type": "folder" }] }],
        "prepare": { "program": ["builder"], "args": ["--base={input:base}"], "keeps_copy": keeps_copy, "done": ["{install}/build/game"] },
        "folders": { "game": [{ "path": "{install}/build" }] },
        "start": { "program": ["build/game"] }
    });
    std::fs::write(path.join("recomplauncher.json"), file.to_string()).unwrap();
    let mut g = Installed { id: "game".into(), path, tag: "v1".into(), set_up: "v1".into(), ..Default::default() };
    g.setup_inputs.insert("base".into(), dir.join("source"));
    let mut lib = Library::default();
    lib.installed.insert("game".into(), g);
    let app = tests::app_in(&dir, lib);
    (dir, app)
}

#[test]
fn only_hold_the_automatic_update_while_the_source_is_offline() {
    let (dir, st) = built_game("offline", false);
    let updates = HashMap::from([("game".into(), "v2".into())]);
    assert_eq!(updates_needing_files(&st, &updates), ["game"]);
    assert_eq!(st.lib.lock().unwrap().installed["game"].tag, "v1");
    std::fs::create_dir(dir.join("source")).unwrap();
    assert!(updates_needing_files(&st, &updates).is_empty());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_game_that_can_build_from_what_it_kept_still_updates() {
    let (dir, st) = built_game("kept", true);
    let g = st.lib.lock().unwrap().installed["game"].clone();
    let p = profile_of(&st, "game", &g).unwrap();
    assert!(game_status(&st, &g, &p, None).ready);
    assert!(!update_needs_files(&st, &g, "v2"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_retained_build_still_needs_a_required_file_never_picked() {
    let (dir, st) = built_game("kept-extra", true);
    let path = dir.join("game/recomplauncher.json");
    let mut file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    file["inputs"].as_array_mut().unwrap().push(json!({
        "id": "extra", "role": "other", "label": "Extra files", "formats": [{ "type": "folder" }]
    }));
    std::fs::write(path, file.to_string()).unwrap();
    let mut g = st.lib.lock().unwrap().installed["game"].clone();
    let p = profile_of(&st, "game", &g).unwrap();
    assert!(game_status(&st, &g, &p, None).ready);
    assert!(update_needs_files(&st, &g, "v2"));

    // Setup can reuse a file it was given before, even after the source drive goes away.
    g.setup_inputs.insert("extra".into(), dir.join("extra"));
    assert!(!update_needs_files(&st, &g, "v2"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_game_already_missing_its_build_can_still_get_a_fix() {
    let (dir, st) = built_game("missing", false);
    std::fs::remove_file(dir.join("game/build/game")).unwrap();
    let updates = HashMap::from([("game".into(), "v2".into())]);
    assert!(updates_needing_files(&st, &updates).is_empty());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_pack_waits_for_the_files_of_a_playable_game_only() {
    let (dir, st) = built_game("pack", false);
    let path = dir.join("game/recomplauncher.json");
    let mut file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    file["inputs"] = json!([
        { "id": "base", "role": "game", "label": "First", "formats": [{ "type": "folder" }] },
        { "id": "other", "role": "game", "label": "Second", "formats": [{ "type": "folder" }] }
    ]);
    file["games"] = json!([
        { "id": "first", "name": "First", "inputs": ["base"] },
        { "id": "second", "name": "Second", "inputs": ["other"] }
    ]);
    std::fs::write(path, file.to_string()).unwrap();
    let mut g = st.lib.lock().unwrap().installed["game"].clone();
    g.set_up.clear();
    g.games.entry("first".into()).or_default().set_up = "v1".into();
    assert!(update_needs_files(&st, &g, "v2"));
    std::fs::create_dir(dir.join("source")).unwrap();
    assert!(!update_needs_files(&st, &g, "v2"));
    let _ = std::fs::remove_dir_all(dir);
}

fn isolated(name: &str) -> bool {
    if std::env::var(CHILD).as_deref() == Ok(name) {
        return false;
    }
    // The catalog's once-per-launch flag, network gates and RL_API are process-wide.
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", name, "--nocapture"])
        .env(CHILD, name)
        .output().unwrap();
    assert!(out.status.success(), "{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    true
}

struct Site {
    app: App,
    approved: Arc<AtomicUsize>,
    catalogs: Arc<AtomicUsize>,
    /// Release lists the site sent.
    lists: Arc<AtomicUsize>,
    stop: std::sync::mpsc::Sender<()>,
    server: Option<std::thread::JoinHandle<()>>,
}

impl Site {
    fn new(approved: usize) -> Self {
        Self::with_linux_tag(approved, None)
    }

    /// `linux`: the release the store checked for the game's Linux build (`linux_tag`), if it has one.
    fn with_linux_tag(approved: usize, linux: Option<usize>) -> Self {
        Self::with_list(approved, move |approved| {
            let mut entry = json!({"id": "game", "repo": REPO, "tag": format!("v{approved}")});
            if let Some(linux) = linux {
                entry["linux_tag"] = json!(format!("v{linux}"));
            }
            json!({"apps": [entry]})
        })
    }

    /// The game was taken off the store: the site keeps its name for players who have it, and leaves
    /// out its project and its files.
    fn with_the_game_taken_off() -> Self {
        let kept = json!({"id": "game", "name": "Game", "custom": true});
        let list = json!({"apps": [{"id": "other", "repo": "me/other"}], "apps_min": [{"min": "0.90.0-beta.27", "gone": true, "apps": [kept]}]});
        Self::with_list(1, move |_| list.clone())
    }

    /// `list`: the games list the site sends, given the approved release.
    fn with_list(approved: usize, list: impl Fn(usize) -> Value + Send + 'static) -> Self {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        std::env::set_var("RL_API", format!("http://{}", listener.local_addr().unwrap()));
        let approved = Arc::new(AtomicUsize::new(approved));
        let catalogs = Arc::new(AtomicUsize::new(0));
        let version = approved.clone();
        let requests = catalogs.clone();
        let lists = Arc::new(AtomicUsize::new(0));
        let sent = lists.clone();
        let (stop, stopped) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || loop {
            if stopped.try_recv().is_ok() {
                return;
            }
            let (mut stream, _) = match listener.accept() {
                Ok(s) => s,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(2));
                    continue;
                }
                Err(e) => panic!("{e}"),
            };
            stream.set_nonblocking(false).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut request = String::new();
            BufReader::new(&mut stream).read_line(&mut request).unwrap();
            let approved = version.load(Ordering::SeqCst);
            let body = if request.starts_with("GET /pc-catalog.json ") {
                requests.fetch_add(1, Ordering::SeqCst);
                list(approved)
            } else {
                assert!(request.starts_with("GET /api/sf.php?repo=approval-probe "), "{request}");
                sent.fetch_add(1, Ordering::SeqCst);
                let files = ["game-windows-x64.zip", "game-linux-x64.tar.gz", "game-linux-arm64.tar.gz", "game-macos-arm64.zip", "game-macos-x64.zip"];
                json!([3, 2, 1].map(|v| json!({"tag_name": format!("v{v}"), "assets": files.map(|name| json!({"name": name, "browser_download_url": "https://example.invalid/game.zip", "size": 10}))})))
            };
            let status = if approved == 0 { "503 Service Unavailable" } else { "200 OK" };
            let body = body.to_string();
            write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        let dir = std::env::temp_dir().join(format!("rl-update-catalog-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut lib = Library::default();
        // Site-only releases prevent the offline case from contacting GitHub's fallback API.
        lib.installed.insert("game".into(), Installed { id: "game".into(), repo: REPO.into(), tag: "v1".into(), path: dir.join("game"), ..Default::default() });
        let app = App {
            dir, http: reqwest::Client::builder().no_proxy().build().unwrap(), lib: Mutex::new(lib),
            jobs: Mutex::new(HashMap::new()), running: Mutex::new(HashMap::new()), pids: Mutex::new(HashMap::new()), started: Mutex::new(HashMap::new()),
            download_slot: Arc::new(tokio::sync::Semaphore::new(1)), moving: Mutex::new(HashSet::new()), uninstalling: Mutex::default(), overlay_open: AtomicBool::new(false), looked: Mutex::new(HashSet::new()), headless: AtomicBool::new(false), saving: Default::default(),
        };
        Self { app, approved, catalogs, lists, stop, server: Some(server) }
    }
}

impl Drop for Site {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        if let Some(server) = self.server.take() { let _ = server.join(); }
        let _ = std::fs::remove_dir_all(&self.app.dir);
    }
}

#[test]
fn manual_checks_refresh_the_approved_release() {
    if isolated("update_check_tests::manual_checks_refresh_the_approved_release") { return; }
    let site = Site::new(1);
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        assert!(check_updates_for(&site.app, None, true).await.unwrap().is_empty());
        assert_eq!(site.catalogs.load(Ordering::SeqCst), 1);
        site.approved.store(2, Ordering::SeqCst);
        // Background checks keep using the session's cached approval.
        assert!(check_updates_for(&site.app, None, false).await.unwrap().is_empty());
        assert_eq!(site.catalogs.load(Ordering::SeqCst), 1);
        let updates = check_updates_for(&site.app, None, true).await.unwrap();
        // v3 is already released too, but the site has only approved v2.
        assert_eq!(updates.get("game").map(String::as_str), Some("v2"));
        assert_eq!(site.catalogs.load(Ordering::SeqCst), 2);
    });
}

#[test]
fn a_background_check_asks_again_for_releases_older_than_the_approval() {
    if isolated("update_check_tests::a_background_check_asks_again_for_releases_older_than_the_approval") { return; }
    let site = Site::new(2);
    // Saved an hour ago, before v2 came out: young enough to be used as it is.
    let releases = site.app.dir.join("cache/releases");
    std::fs::create_dir_all(&releases).unwrap();
    let saved = releases.join("sourceforge_approval-probe.json");
    std::fs::write(&saved, json!([{"tag_name": "v1", "assets": []}]).to_string()).unwrap();
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    std::fs::File::options().write(true).open(&saved).unwrap().set_modified(hour_ago).unwrap();
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, false)).unwrap();
    assert_eq!(updates.get("game").map(String::as_str), Some("v2"));
    assert_eq!(site.lists.load(Ordering::SeqCst), 1);
}

/// A list with only v1 on disk, saved an hour ago: young enough to be used as it is.
#[cfg(target_os = "linux")]
fn hour_old_list_with_v1(site: &Site) {
    let releases = site.app.dir.join("cache/releases");
    std::fs::create_dir_all(&releases).unwrap();
    let saved = releases.join("sourceforge_approval-probe.json");
    std::fs::write(&saved, json!([{"tag_name": "v1", "assets": []}]).to_string()).unwrap();
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    std::fs::File::options().write(true).open(&saved).unwrap().set_modified(hour_ago).unwrap();
}

// A game's Linux build can have a release of its own (`linux_tag`): that's the one the list must have.
#[cfg(target_os = "linux")]
#[test]
fn a_linux_build_asks_again_for_its_own_release() {
    if isolated("update_check_tests::a_linux_build_asks_again_for_its_own_release") { return; }
    // Windows is on v1, which the list has; Linux's own v2 isn't in it yet.
    let site = Site::with_linux_tag(1, Some(2));
    hour_old_list_with_v1(&site);
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, false)).unwrap();
    assert_eq!(updates.get("game").map(String::as_str), Some("v2"));
    assert_eq!(site.lists.load(Ordering::SeqCst), 1);
}

#[cfg(target_os = "linux")]
#[test]
fn a_linux_build_on_its_own_release_ignores_a_newer_windows_one() {
    if isolated("update_check_tests::a_linux_build_on_its_own_release_ignores_a_newer_windows_one") { return; }
    // Windows has moved to v3, missing from the list; Linux stays on v1, which the list has.
    let site = Site::with_linux_tag(3, Some(1));
    hour_old_list_with_v1(&site);
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, false)).unwrap();
    assert_eq!(updates.get("game"), None);
    assert_eq!(site.lists.load(Ordering::SeqCst), 0);
}

#[test]
fn a_list_saved_minutes_ago_is_not_asked_for_again() {
    if isolated("update_check_tests::a_list_saved_minutes_ago_is_not_asked_for_again") { return; }
    let site = Site::new(2);
    let releases = site.app.dir.join("cache/releases");
    std::fs::create_dir_all(&releases).unwrap();
    std::fs::write(releases.join("sourceforge_approval-probe.json"), json!([{"tag_name": "v1", "assets": []}]).to_string()).unwrap();
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, false)).unwrap();
    assert_eq!(updates.get("game"), None);
}

#[test]
fn manual_checks_keep_cached_approval_when_the_site_fails() {
    if isolated("update_check_tests::manual_checks_keep_cached_approval_when_the_site_fails") { return; }
    let site = Site::new(2);
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        assert_eq!(check_updates_for(&site.app, None, true).await.unwrap().get("game").map(String::as_str), Some("v2"));
        site.approved.store(0, Ordering::SeqCst);
        assert_eq!(check_updates_for(&site.app, None, true).await.unwrap().get("game").map(String::as_str), Some("v2"));
        assert_eq!(site.catalogs.load(Ordering::SeqCst), 2);
    });
}

// The store let out v9, which its project took down. v3 is the newest, and held.
#[test]
fn a_check_offers_nothing_and_says_nothing_when_the_let_out_release_is_gone() {
    if isolated("update_check_tests::a_check_offers_nothing_and_says_nothing_when_the_let_out_release_is_gone") { return; }
    let site = Site::new(9);
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, true)).unwrap();
    assert!(updates.is_empty(), "{updates:?}");
}

/// What build_check says of the site's game, with its list on disk `age` seconds old.
fn build_known(approved: usize, age: u64) -> Option<bool> {
    let site = Site::new(approved);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(catalog::releases(&site.app.http, &site.app.dir, REPO, true)).unwrap();
    let list = std::fs::read_dir(site.app.dir.join("cache/releases")).unwrap().next().unwrap().unwrap().path();
    let then = std::time::SystemTime::now() - Duration::from_secs(age);
    std::fs::File::options().append(true).open(list).unwrap().set_modified(then).unwrap();
    rt.block_on(builds_here(&site.app, vec!["game".into()])).unwrap().get("game").copied()
}

#[test]
fn a_let_out_release_in_the_list_counts_as_a_build() {
    if isolated("update_check_tests::a_let_out_release_in_the_list_counts_as_a_build") { return; }
    assert_eq!(build_known(2, 0), Some(true));
}

#[test]
fn a_let_out_release_that_is_gone_is_no_build() {
    if isolated("update_check_tests::a_let_out_release_that_is_gone_is_no_build") { return; }
    assert_eq!(build_known(9, 0), Some(false));
}

#[test]
fn an_old_list_does_not_say_a_let_out_release_is_no_build() {
    if isolated("update_check_tests::an_old_list_does_not_say_a_let_out_release_is_no_build") { return; }
    assert_eq!(build_known(9, catalog::RELEASES_FRESH + 60), None);
}

/// What an install of the site's game finds, with the store's release `approved` and `tag` picked.
fn found_to_install(approved: usize, tag: Option<&str>) -> Res<Vec<Release>> {
    let site = Site::new(approved);
    let entry = json!({"id": "game", "repo": REPO, "tag": format!("v{approved}")});
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(releases_to_install(&site.app, &entry, REPO, "game", tag))
}

#[test]
fn an_install_says_a_let_out_release_that_is_gone_isnt_available() {
    if isolated("update_check_tests::an_install_says_a_let_out_release_that_is_gone_isnt_available") { return; }
    assert_eq!(found_to_install(9, None).unwrap_err().to_string(), NOT_AVAILABLE);
}

#[test]
fn a_version_picked_by_hand_installs_though_the_let_out_release_is_gone() {
    if isolated("update_check_tests::a_version_picked_by_hand_installs_though_the_let_out_release_is_gone") { return; }
    assert_eq!(found_to_install(9, Some("v2")).unwrap().len(), 3);
}

/// What the update check offers for the installed game.
fn offered(site: &Site) -> Option<String> {
    let check = check_updates_for(&site.app, None, true);
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check).unwrap().remove("game")
}

/// The project an install of the game takes its release from, or what it says instead.
fn install_from(site: &Site) -> Result<String, String> {
    let list = catalog::catalog(&site.app.http, &site.app.dir, false);
    let cat = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(list).unwrap().data;
    let had = site.app.lib.lock().unwrap().installed.get("game").cloned();
    project_of_game(&cat, "game", had.as_ref()).map_err(|e| e.to_string())
}

// #2079: the check went by the installed game's own project, the install by the list's, which has none.
#[test]
fn a_game_taken_off_the_store_is_offered_no_update() {
    if isolated("update_check_tests::a_game_taken_off_the_store_is_offered_no_update") { return; }
    assert_eq!(offered(&Site::with_the_game_taken_off()), None);
}

#[test]
fn installing_a_game_taken_off_the_store_says_so() {
    if isolated("update_check_tests::installing_a_game_taken_off_the_store_says_so") { return; }
    assert_eq!(install_from(&Site::with_the_game_taken_off()), Err(catalog::NOT_IN_STORE.text.to_string()));
}

#[test]
fn the_releases_of_a_game_taken_off_the_store_cant_be_installed() {
    if isolated("update_check_tests::the_releases_of_a_game_taken_off_the_store_cant_be_installed") { return; }
    let site = Site::with_the_game_taken_off();
    let info = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(update_info_for(&site.app, "game")).unwrap();
    assert_eq!((&info["offered"], &info["refused"]), (&Value::Null, &json!(catalog::NOT_IN_STORE.text)));
}

#[test]
fn the_releases_of_a_game_hidden_for_a_security_check_cant_be_installed() {
    if isolated("update_check_tests::the_releases_of_a_game_hidden_for_a_security_check_cant_be_installed") { return; }
    let site = Site::with_list(1, |_| json!({"apps": [{"id": "game", "custom": true, "hidden_for": "security"}]}));
    let info = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(update_info_for(&site.app, "game")).unwrap();
    assert_eq!((&info["offered"], &info["refused"]), (&Value::Null, &json!(catalog::SECURITY_CHECK.text)));
}

#[test]
fn a_game_back_from_a_security_check_gets_its_updates_back() {
    if isolated("update_check_tests::a_game_back_from_a_security_check_gets_its_updates_back") { return; }
    let site = Site::with_list(1, |approved| match approved {
        1 => json!({"apps": [{"id": "game", "custom": true, "hidden_for": "security"}]}),
        _ => json!({"apps": [{"id": "game", "repo": REPO, "tag": "v2"}]}),
    });
    assert_eq!(offered(&site), None);
    site.approved.store(2, Ordering::SeqCst);
    assert_eq!(offered(&site).as_deref(), Some("v2"));
    assert_eq!(install_from(&site).as_deref(), Ok(REPO));
}

#[test]
fn a_game_the_store_lists_again_gets_its_updates_back() {
    if isolated("update_check_tests::a_game_the_store_lists_again_gets_its_updates_back") { return; }
    let site = Site::with_list(1, |approved| match approved {
        1 => json!({"apps": [{"id": "game", "custom": true}]}),
        _ => json!({"apps": [{"id": "game", "repo": REPO, "tag": "v2"}]}),
    });
    assert_eq!(offered(&site), None);
    site.approved.store(2, Ordering::SeqCst);
    assert_eq!(offered(&site).as_deref(), Some("v2"));
    assert_eq!(install_from(&site).as_deref(), Ok(REPO));
}

#[test]
fn a_game_the_player_added_keeps_getting_updates() {
    if isolated("update_check_tests::a_game_the_player_added_keeps_getting_updates") { return; }
    let site = Site::with_list(1, |_| json!({"apps": [{"id": "other", "repo": "me/other"}]}));
    catalog::save_mine(&site.app.dir, &[json!({"id": "game", "repo": REPO, "custom": true})]).unwrap();
    assert_eq!(offered(&site).as_deref(), Some("v3"));
    assert_eq!(install_from(&site).as_deref(), Ok(REPO));
}

#[test]
fn a_game_the_list_doesnt_have_is_offered_no_update() {
    if isolated("update_check_tests::a_game_the_list_doesnt_have_is_offered_no_update") { return; }
    let site = Site::with_list(1, |_| json!({"apps": [{"id": "other", "repo": "me/other"}]}));
    assert_eq!(offered(&site), None);
}

// Without the list there's no telling whether the store has the game, so nothing changes for it.
#[test]
fn a_list_that_couldnt_be_loaded_takes_no_update_away() {
    if isolated("update_check_tests::a_list_that_couldnt_be_loaded_takes_no_update_away") { return; }
    // The site answers nothing. The game's releases are on disk from before.
    let site = Site::new(0);
    let releases = site.app.dir.join("cache/releases");
    std::fs::create_dir_all(&releases).unwrap();
    let files = ["game-windows-x64.zip", "game-linux-x64.tar.gz", "game-linux-arm64.tar.gz", "game-macos-arm64.zip", "game-macos-x64.zip"];
    let assets = files.map(|name| json!({"name": name, "browser_download_url": "https://example.invalid/game.zip", "size": 10}));
    let kept = json!([{"tag_name": "v2", "assets": assets}, {"tag_name": "v1", "assets": []}]);
    std::fs::write(releases.join("sourceforge_approval-probe.json"), kept.to_string()).unwrap();
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&site.app, None, false)).unwrap();
    assert_eq!(updates.get("game").map(String::as_str), Some("v2"));
}

/// Hookshot installed from its GitHub project at v2.1.0, after the catalog moved it to its own
/// Forgejo server, where v2.3.2 came out. Both projects' release lists are on disk and fresh, so
/// nothing is asked of the network.
struct MovedHookshot(App);

impl MovedHookshot {
    fn new(test: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-moved-hookshot-{}-{test}", std::process::id()));
        std::fs::create_dir_all(dir.join("cache/releases")).unwrap();
        // As the site sends it: a Forgejo project's repo without the launcher's "forgejo:".
        let cat = json!({"apps": [{"id": "hookshot", "host": "forgejo", "repo": "git.notrexed.dev/Hookshot/Hookshot", "tag": "v2.3.2"}]});
        std::fs::write(dir.join("cache/pc-catalog.json"), cat.to_string()).unwrap();
        let github = json!([
            hookshot_release("nightly", true, &["Hookshot-v2.2.0-rc.1-114-g8b762704-Windows-x64.zip", "Hookshot-v2.2.0-rc.1-114-g8b762704-x86_64.AppImage"]),
            hookshot_release("rc", true, &["Hookshot-v2.2.0-rc.1-x86_64.AppImage"]),
            hookshot_release("v2.1.0", false, &["Hookshot-v2.1.0-Windows-x64.zip", "Hookshot-v2.1.0-x86_64.AppImage"]),
        ]);
        std::fs::write(dir.join("cache/releases/NotRexed__Hookshot.json"), github.to_string()).unwrap();
        let forgejo = json!([hookshot_release("v2.3.2", false, &["Hookshot-v2.3.2-Windows-x64.zip", "Hookshot-v2.3.2-x86_64.AppImage"])]);
        std::fs::write(dir.join("cache/releases/forgejo_git.notrexed.dev__Hookshot__Hookshot.json"), forgejo.to_string()).unwrap();
        let mut lib = Library::default();
        let installed = Installed { id: "hookshot".into(), name: "Hookshot".into(), repo: "NotRexed/Hookshot".into(), tag: "v2.1.0".into(), path: dir.join("hookshot"), ..Default::default() };
        lib.installed.insert("hookshot".into(), installed);
        Self(App {
            dir, http: reqwest::Client::new(), lib: Mutex::new(lib),
            jobs: Mutex::default(), running: Mutex::default(), pids: Mutex::default(), started: Mutex::default(),
            download_slot: Arc::new(tokio::sync::Semaphore::new(1)), moving: Mutex::default(), uninstalling: Mutex::default(), overlay_open: AtomicBool::new(false), looked: Mutex::default(), headless: AtomicBool::new(false), saving: Default::default(),
        })
    }
}

impl Drop for MovedHookshot {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0.dir);
    }
}

/// Out yesterday, so it's in the news too.
fn hookshot_release(tag: &str, prerelease: bool, files: &[&str]) -> Value {
    let date = (chrono::Utc::now() - chrono::Duration::days(1)).to_rfc3339();
    let assets: Vec<Value> = files.iter().map(|name| json!({"name": name, "browser_download_url": format!("https://example.invalid/{name}"), "size": 10})).collect();
    json!({"tag_name": tag, "prerelease": prerelease, "published_at": date, "assets": assets})
}

// Hookshot has builds for Windows and Linux on x86-64 only.
#[cfg(all(target_arch = "x86_64", any(target_os = "linux", target_os = "windows")))]
#[test]
fn the_badge_offers_the_release_of_the_project_a_game_moved_to() {
    let hookshot = MovedHookshot::new("badge");
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&hookshot.0, None, false)).unwrap();
    assert_eq!(updates.get("hookshot").map(String::as_str), Some("v2.3.2"));
}

#[test]
fn the_update_check_leaves_a_moved_games_own_project_until_its_next_install() {
    let hookshot = MovedHookshot::new("own-project");
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&hookshot.0, None, false)).unwrap();
    let repo = hookshot.0.lib.lock().unwrap().installed["hookshot"].repo.clone();
    assert_eq!(repo, "NotRexed/Hookshot");
}

#[test]
fn the_news_leaves_out_a_game_taken_off_the_store() {
    let hookshot = MovedHookshot::new("news-taken-off");
    let list = json!({"apps": [{"id": "hookshot", "custom": true}]});
    std::fs::write(hookshot.0.dir.join("cache/pc-catalog.json"), list.to_string()).unwrap();
    let news = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(news_for(&hookshot.0)).unwrap();
    assert!(news.is_empty());
}

#[test]
fn the_news_shows_the_releases_of_the_project_a_game_moved_to() {
    let hookshot = MovedHookshot::new("news");
    let news = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(news_for(&hookshot.0)).unwrap();
    let tags: Vec<&str> = news.iter().map(|n| n.tag.as_str()).collect();
    assert_eq!(tags, ["v2.3.2"]);
}

#[test]
fn a_picked_version_the_list_lacks_is_looked_up_by_its_tag() {
    if isolated("update_check_tests::a_picked_version_the_list_lacks_is_looked_up_by_its_tag") { return; }
    // Asked for, and the project hasn't got it.
    assert_eq!(found_to_install(2, Some("v0")).unwrap_err().to_string(), NOT_AVAILABLE);
}

/// Whether the page says there's a build for Linux: v2 has none, v1 does when `older`.
fn linux_build(older: bool) -> Option<bool> {
    let entry = json!({ "id": "game", "assets": { "linux": "*linux*" } });
    let release = |tag: &str, file: &str| json!({ "tag_name": tag, "assets": [{ "name": file, "browser_download_url": "https://example.invalid/x", "size": 1 }] });
    let first = if older { "game-linux.tar.gz" } else { "game-windows-x64.zip" };
    let rels: Vec<Release> = serde_json::from_value(json!([release("v2", "game-windows-x64.zip"), release("v1", first)])).unwrap();
    installs_here(&entry, &rels, "linux")
}

#[test]
fn the_release_before_counts_as_a_build_when_an_install_would_take_it() {
    assert_eq!(linux_build(true), Some(true));
}

#[test]
fn no_release_with_a_build_is_no_build() {
    assert_eq!(linux_build(false), Some(false));
}

/// What the problem check says about the player's copy, by title and level, when the copy is gone.
fn copy_checks(app: &App) -> Vec<(&'static str, &'static str)> {
    let about_copy = ["The game's files are in its folder", "Your copy of the game isn't there anymore", "It hasn't been built from your copy yet", "Builds when you press Play", "The game built from your copy isn't there anymore"];
    let checks = troubleshoot_game(app, "game".into(), None).unwrap();
    checks.iter().filter(|c| about_copy.contains(&c.title)).map(|c| (c.level, c.title)).collect()
}

fn change_game(app: &App, change: impl Fn(&mut Installed)) {
    change(app.lib.lock().unwrap().installed.get_mut("game").unwrap());
}

#[test]
fn the_problem_check_finds_a_built_game_fine_after_free_up_space() {
    let (dir, st) = built_game("check-freed", true);
    change_game(&st, |g| forget_picks(g, &[dir.join("source")]));
    assert_eq!(copy_checks(&st), [("ok", "The game's files are in its folder")]);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_problem_check_finds_a_built_game_fine_when_the_player_deleted_the_copy() {
    let (dir, st) = built_game("check-deleted", true);
    assert_eq!(copy_checks(&st), [("ok", "The game's files are in its folder")]);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_problem_check_says_an_update_needs_a_new_build_and_not_the_copy() {
    let (dir, st) = built_game("check-update", true);
    change_game(&st, |g| {
        forget_picks(g, &[dir.join("source")]);
        g.tag = "v2".into();
    });
    assert_eq!(copy_checks(&st), [("info", "Builds when you press Play")]);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_problem_check_still_asks_for_the_copy_of_a_game_never_built() {
    let (dir, st) = built_game("check-never", true);
    change_game(&st, |g| {
        forget_picks(g, &[dir.join("source")]);
        g.set_up.clear();
    });
    assert_eq!(copy_checks(&st), [("bad", "It hasn't been built from your copy yet")]);
    let _ = std::fs::remove_dir_all(dir);
}

/// The program is there, a file of `prepare.done` isn't, and the step can build from what it kept.
#[test]
fn the_problem_check_says_a_missing_build_is_made_again_without_the_copy() {
    let (dir, st) = built_game("check-missing", true);
    change_game(&st, |g| forget_picks(g, &[dir.join("source")]));
    let path = dir.join("game/recomplauncher.json");
    let mut file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    file["prepare"]["done"] = json!(["{install}/build/game", "{install}/build/data.pak"]);
    std::fs::write(path, file.to_string()).unwrap();
    let checks = troubleshoot_game(&st, "game".into(), None).unwrap();
    let gone = checks.iter().find(|c| c.title == "The game built from your copy isn't there anymore").unwrap();
    assert_eq!((gone.level, gone.fix), ("bad", "setup"));
    let _ = std::fs::remove_dir_all(dir);
}

/// What the setup builds is the game's own program here.
#[test]
fn the_problem_check_says_a_program_the_setup_makes_was_not_built() {
    let (dir, st) = built_game("check-no-program", true);
    std::fs::create_dir(dir.join("source")).unwrap();
    std::fs::write(dir.join("source/data.bin"), b"copy").unwrap();
    std::fs::remove_file(dir.join("game/build/game")).unwrap();
    let checks = troubleshoot_game(&st, "game".into(), None).unwrap();
    let wrong: Vec<_> = checks.iter().filter(|c| c.level == "bad").map(|c| (c.title, c.fix)).collect();
    assert_eq!(wrong, [("The game built from your copy isn't there anymore", "setup")]);
    let _ = std::fs::remove_dir_all(dir);
}

/// The release brought the program, and the player hasn't picked a copy yet: both are said.
#[test]
fn the_problem_check_still_says_a_program_of_the_release_is_gone() {
    let (dir, st) = built_game("check-shipped-program", true);
    std::fs::remove_file(dir.join("game/build/game")).unwrap();
    let path = dir.join("game/recomplauncher.json");
    let mut file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    file.as_object_mut().unwrap().remove("prepare");
    std::fs::write(path, file.to_string()).unwrap();
    change_game(&st, |g| {
        g.setup_inputs.clear();
        g.files = vec!["build/game".into()];
    });
    let checks = troubleshoot_game(&st, "game".into(), None).unwrap();
    let wrong: Vec<_> = checks.iter().filter(|c| c.level == "bad").map(|c| c.title).collect();
    assert_eq!(wrong, ["The program it starts isn't there", "Your copy of the game isn't set yet"]);
    let _ = std::fs::remove_dir_all(dir);
}

/// The copy is there and the folder built from it isn't: Easy Setup builds it, picking the copy again doesn't.
#[test]
fn the_problem_check_offers_easy_setup_for_a_build_folder_that_is_gone() {
    let p: profile::Profile = serde_json::from_value(json!({
        "game": { "kind": "folder", "label": "Your copy" },
        "prepare": { "program": ["builder"] },
        "start": { "program": ["game"], "args": ["--play", "{home}/Games/Hookshot"] }
    })).unwrap();
    let status = setup_state::Status { ready: false, reason: "build_missing", detail: "/home/ada/Games/Hookshot".into(), changed: false };
    let checks = setup_checks(&p, &Installed::default(), &status);
    assert_eq!(checks.iter().map(|c| (c.detail.as_str(), c.fix)).collect::<Vec<_>>(), [("/home/ada/Games/Hookshot", "setup")]);
}

/// Wii U's common key, which only one format of the copy needs: Play leaves it out too.
#[test]
fn play_asks_for_no_shared_key_the_gone_copy_may_not_have_needed() {
    let p: profile::Profile = serde_json::from_value(json!({
        "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "folder" }, { "type": "file", "extensions": ["wud"], "requires": ["key"] }] },
            { "id": "key", "label": "Common key", "role": "key", "shared": "wiiu.common-key" }
        ],
        "start": { "program": ["game"] }
    })).unwrap();
    let dir = std::env::temp_dir().join(format!("rl-play-shared-key-{}", std::process::id()));
    let g = Installed { path: dir.join("game"), ..Default::default() };
    let now = play_profile(&p, &g, &dir).unwrap();
    assert_eq!(inputs::resolve(&now, &g, &dir), Ok(BTreeMap::new()));
}

#[test]
fn a_game_that_left_the_list_while_its_install_waited_isnt_installed() {
    if isolated("update_check_tests::a_game_that_left_the_list_while_its_install_waited_isnt_installed") { return; }
    let site = Site::with_list(1, |approved| match approved {
        1 => json!({"apps": [{"id": "game", "repo": REPO, "tag": "v1"}]}),
        _ => json!({"apps": [{"id": "other", "repo": "owner/other", "tag": "v1"}]}),
    });
    offered(&site);
    assert!(still_listed(&site.app, "game", None).is_ok());
    site.approved.store(2, Ordering::SeqCst);
    offered(&site);
    assert_eq!(still_listed(&site.app, "game", None).unwrap_err().to_string(), NOT_LISTED);
}

#[test]
fn an_install_that_waited_goes_on_without_a_list() {
    if isolated("update_check_tests::an_install_that_waited_goes_on_without_a_list") { return; }
    assert!(still_listed(&Site::new(1).app, "game", None).is_ok());
}
