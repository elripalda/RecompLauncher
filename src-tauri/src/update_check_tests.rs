//! Update checks use a local site and disposable cache, without an installed game.

use super::*;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::AtomicUsize;
use std::time::Duration;

const CHILD: &str = "RL_TEST_UPDATE_CATALOG";
const REPO: &str = "sourceforge:approval-probe";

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
                let mut entry = json!({"id": "game", "repo": REPO, "tag": format!("v{approved}")});
                if let Some(linux) = linux {
                    entry["linux_tag"] = json!(format!("v{linux}"));
                }
                json!({"apps": [entry]})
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

/// What a check makes of a game that came with the version `tag` and whose program was written on
/// `made`: the release it's on after it, and the update offered. Its project's releases are `out`,
/// newest first, (tag, day). The list and the catalog are on disk, so nothing is asked of the network.
fn checked_game(test: &str, tag: &str, asset: &str, made: &str, out: &[(&str, &str)]) -> (String, Option<String>) {
    let dir = std::env::temp_dir().join(format!("rl-version-zero-{}-{test}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("cache/releases")).unwrap();
    std::fs::create_dir_all(dir.join("game")).unwrap();
    std::fs::write(dir.join("cache/pc-catalog.json"), json!({"apps": [{"id": "game", "repo": "dev-a/SkyRacer"}]}).to_string()).unwrap();
    let release = |(tag, day): &(&str, &str)| {
        let mut r = hookshot_release(tag, false, &["game-windows-x64.zip", "game-linux-x64.tar.gz", "game-linux-arm64.tar.gz", "game-macos-arm64.zip", "game-macos-x64.zip"]);
        r["published_at"] = json!(format!("{day}T12:00:00Z"));
        r
    };
    let list: Vec<Value> = out.iter().map(release).collect();
    std::fs::write(dir.join("cache/releases/dev-a__SkyRacer.json"), json!(list).to_string()).unwrap();
    let program = std::fs::File::create(dir.join("game/program")).unwrap();
    let secs = released_secs(&format!("{made}T12:00:00Z")).unwrap() as u64;
    program.set_modified(std::time::UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
    let mut lib = Library::default();
    let game = Installed { id: "game".into(), repo: "dev-a/SkyRacer".into(), tag: tag.into(), asset: asset.into(), path: dir.join("game"), exe: Some("program".into()), ..Default::default() };
    lib.installed.insert("game".into(), game);
    let app = App {
        dir, http: reqwest::Client::new(), lib: Mutex::new(lib),
        jobs: Mutex::default(), running: Mutex::default(), pids: Mutex::default(), started: Mutex::default(),
        download_slot: Arc::new(tokio::sync::Semaphore::new(1)), moving: Mutex::default(), uninstalling: Mutex::default(), overlay_open: AtomicBool::new(false), looked: Mutex::default(), headless: AtomicBool::new(false), saving: Default::default(),
    };
    let updates = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(check_updates_for(&app, None, false)).unwrap();
    let on = app.lib.lock().unwrap().installed["game"].tag.clone();
    let _ = std::fs::remove_dir_all(&app.dir);
    (on, updates.get("game").cloned())
}

const TWO_RELEASES: &[(&str, &str)] = &[("v2.0.0", "2026-10-01"), ("v1.0.0", "2026-09-01")];

#[test]
fn a_game_brought_over_as_0_0_0_is_on_the_release_its_program_is_from() {
    let (on, update) = checked_game("newest", "v0.0.0", "", "2026-10-10", TWO_RELEASES);
    assert_eq!((on.as_str(), update), ("v2.0.0", None));
}

#[test]
fn an_older_game_brought_over_as_0_0_0_still_gets_its_update() {
    let (on, update) = checked_game("older", "0.0.0", "", "2026-09-10", TWO_RELEASES);
    assert_eq!((on.as_str(), update.as_deref()), ("v1.0.0", Some("v2.0.0")));
}

#[test]
fn a_game_on_a_0_0_0_its_project_released_stays_on_it() {
    let out = [TWO_RELEASES, &[("v0.0.0", "2026-08-01")]].concat();
    let (on, update) = checked_game("released", "0.0.0", "", "2026-10-10", &out);
    assert_eq!((on.as_str(), update.as_deref()), ("v0.0.0", Some("v2.0.0")));
}

#[test]
fn a_game_installed_here_from_a_0_0_0_thats_gone_keeps_its_version() {
    let (on, update) = checked_game("installed", "v0.0.0", "game.zip", "2026-10-10", TWO_RELEASES);
    assert_eq!((on.as_str(), update.as_deref()), ("v0.0.0", Some("v2.0.0")));
}

#[test]
fn a_game_brought_over_with_another_version_thats_gone_keeps_it() {
    let (on, update) = checked_game("other", "v0.0.1", "", "2026-10-10", TWO_RELEASES);
    assert_eq!((on.as_str(), update.as_deref()), ("v0.0.1", Some("v2.0.0")));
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
fn the_news_shows_the_releases_of_the_project_a_game_moved_to() {
    let hookshot = MovedHookshot::new("news");
    let news = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(news_for(&hookshot.0)).unwrap();
    let tags: Vec<&str> = news.iter().map(|n| n.tag.as_str()).collect();
    assert_eq!(tags, ["v2.3.2"]);
}
