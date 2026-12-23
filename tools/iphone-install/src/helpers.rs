//! The helper servers. Apple takes a sign-in only with a few numbers that its own code on a Mac works
//! out, and these servers run that code for computers that can't (it's called anisette). They're never
//! given the player's email or password: those go to Apple and nowhere else.
//!
//! Other people run them. One is down now and then, and Apple turns one away for weeks, so there's a
//! list of them and the next is asked.

use crate::log;
use isideload::anisette::remote_v3::RemoteV3AnisetteProvider;
use isideload::anisette::{AnisetteClientInfo, AnisetteDataResponse, AnisetteProvider};
use isideload::auth::grandslam::GrandSlam;
use isideload::util::storage::SideloadingStorage;
use rootcause::prelude::*;
use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// In the order they're asked: the two Apple took first, on 2026-12-23. The others answered, and Apple
/// turned what they said away (-29004, "possible environment mismatch"), which changes every few weeks.
/// To see it again: `cargo test which_apple_takes -- --ignored --nocapture`.
pub const HELPERS: &[&str] = &[
    "https://mac-ani.jkcoxson.com",
    "https://ani.846969.xyz",
    "https://ani.iloader.app",
    "https://new.ani.sidestore.io",
    "https://ani.sidestore.app",
    "https://ani.sidestore.io",
];

/// How many of them may take one sign-in as far as Apple. Apple locks an account that's tried again
/// and again, for a while.
pub const HEARD_BY_APPLE: usize = 3;

/// How long one may take to answer, and to introduce this computer to Apple, which it does once.
const ANSWER: Duration = Duration::from_secs(15);
const INTRODUCE: Duration = Duration::from_secs(45);

type Helper = Box<dyn AnisetteProvider + Send + Sync>;

pub struct Helpers {
    all: Vec<Helper>,
    /// The one that's asked, which whoever signs in can move on.
    at: Arc<AtomicUsize>,
}

/// One helper's own drawer: Apple knows this computer by another number through each of them.
struct Drawer {
    helper: &'static str,
    inside: Box<dyn SideloadingStorage>,
}

impl Drawer {
    fn key(&self, key: &str) -> String {
        format!("{key} {}", self.helper.trim_start_matches("https://"))
    }
}

impl SideloadingStorage for Drawer {
    fn store(&self, key: &str, value: &str) -> Result<(), Report> {
        self.inside.store(&self.key(key), value)
    }
    fn retrieve(&self, key: &str) -> Result<Option<String>, Report> {
        self.inside.retrieve(&self.key(key))
    }
    fn delete(&self, key: &str) -> Result<bool, Report> {
        self.inside.delete(&self.key(key))
    }
}

fn one(helper: &'static str, storage: Box<dyn SideloadingStorage>) -> Result<RemoteV3AnisetteProvider, Report> {
    Ok(RemoteV3AnisetteProvider::default_provider()?.set_url(helper).set_storage(Box::new(Drawer { helper, inside: storage })))
}

async fn within<T>(limit: Duration, what: impl Future<Output = Result<T, Report>>) -> Result<T, Report> {
    tokio::time::timeout(limit, what).await.map_err(|_| report!("no answer in {} seconds", limit.as_secs()))?
}

impl Helpers {
    pub fn new(at: Arc<AtomicUsize>, storage: fn() -> Box<dyn SideloadingStorage>) -> Result<Helpers, Report> {
        let mut all: Vec<Helper> = vec![];
        for helper in HELPERS {
            all.push(Box::new(one(helper, storage())?));
        }
        Ok(Helpers { all, at })
    }

    fn now(&self) -> usize {
        self.at.load(Ordering::SeqCst)
    }

    /// The one that's asked didn't manage: on to the next, or out with why when it was the last.
    fn next(&self, why: Report) -> Result<(), Report> {
        let at = self.now();
        log(format!("sign-in helper {}: {}", at + 1, crate::setup::plainly(&why)));
        if at + 1 >= self.all.len() {
            return Err(why.context("No helper answers").into());
        }
        self.at.store(at + 1, Ordering::SeqCst);
        Ok(())
    }
}

#[async_trait::async_trait]
impl AnisetteProvider for Helpers {
    async fn get_anisette_data(&self) -> Result<AnisetteDataResponse, Report> {
        loop {
            match within(ANSWER, self.all[self.now()].get_anisette_data()).await {
                Ok(data) => return Ok(data),
                Err(why) => self.next(why)?,
            }
        }
    }

    async fn resync(&self, sim: &str) -> Result<AnisetteDataResponse, Report> {
        within(ANSWER, self.all[self.now()].resync(sim)).await
    }

    async fn get_client_info(&self) -> Result<AnisetteClientInfo, Report> {
        self.all[self.now()].get_client_info().await
    }

    async fn provision(&mut self, gs: &Arc<GrandSlam>, again: bool) -> Result<(), Report> {
        loop {
            let at = self.now();
            match within(INTRODUCE, self.all[at].provision(gs, again)).await {
                Ok(()) => return Ok(()),
                Err(why) => self.next(why)?,
            }
        }
    }

    fn reset_anisette_state(&self) -> Result<bool, Report> {
        self.all[self.now()].reset_anisette_state()
    }
}

/// Whether it was Apple that answered, and not a helper that was down.
pub fn apple_said(said: &str) -> bool {
    said.contains("Auth error")
}

/// Whether another helper could do better. Apple's word on the account itself is the same through all
/// of them, and so is a computer without internet.
pub fn worth_another(said: &str) -> bool {
    let has = |parts: &[&str]| parts.iter().any(|p| said.contains(p));
    crate::setup::word_for(said).is_none_or(|w| w == "busy" || w == "helper") && !has(&["URL Bag", "No helper answers"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use isideload::auth::apple_account::{AppleAccount, TwoFactorCallbackParams, TwoFactorCallbackResponse};
    use isideload::util::storage::InMemoryStorage;

    /// A helper that's down, or one that answers that it hasn't met this computer yet.
    struct Stand(bool);

    #[async_trait::async_trait]
    impl AnisetteProvider for Stand {
        async fn get_anisette_data(&self) -> Result<AnisetteDataResponse, Report> {
            if self.0 {
                return Ok(AnisetteDataResponse::NeedsProvisioning);
            }
            Err(report!("HTTP error: 502 Bad Gateway"))
        }
        async fn get_client_info(&self) -> Result<AnisetteClientInfo, Report> {
            Err(report!("not asked"))
        }
        async fn provision(&mut self, _: &Arc<GrandSlam>, _: bool) -> Result<(), Report> {
            Ok(())
        }
        fn reset_anisette_state(&self) -> Result<bool, Report> {
            Ok(true)
        }
    }

    fn helpers(up: &[bool]) -> Helpers {
        Helpers { all: up.iter().map(|u| Box::new(Stand(*u)) as Helper).collect(), at: Arc::default() }
    }

    #[tokio::test]
    async fn the_next_helper_is_asked_when_one_is_down() {
        let some = helpers(&[false, false, true, true]);
        assert!(matches!(some.get_anisette_data().await, Ok(AnisetteDataResponse::NeedsProvisioning)));
        assert_eq!(some.now(), 2);
    }

    #[tokio::test]
    async fn with_every_helper_down_the_player_is_told_so() {
        let why = helpers(&[false, false]).get_anisette_data().await.unwrap_err();
        assert_eq!(crate::setup::word_for(&why.to_string()), Some("helper"));
    }

    #[tokio::test]
    async fn a_helper_that_says_nothing_isnt_waited_for() {
        let quiet = within(Duration::from_millis(20), std::future::pending::<Result<(), Report>>()).await;
        assert!(quiet.unwrap_err().to_string().contains("no answer"));
    }

    #[test]
    fn another_helper_is_tried_for_what_a_helper_can_change() {
        assert!(worth_another("Auth error -29004: This action could not be completed due to possible environment mismatch."));
        assert!(worth_another("Received error response: 503 Service Temporarily Unavailable"));
        assert!(!worth_another("Auth error -20101: Your Apple ID or password is incorrect."));
        assert!(!worth_another("No 2FA code provided, aborting"));
        assert!(!worth_another("Failed to fetch URL Bag"));
    }

    #[test]
    fn a_helper_thats_down_isnt_an_answer_from_apple() {
        assert!(apple_said("Failed to log in to Apple ID: GrandSlam error during initial login request: Auth error -22410: This action could not be completed. Try again."));
        assert!(!apple_said("Failed to get anisette data for login: Failed to provision: HTTP error: 502 Bad Gateway"));
    }

    #[test]
    fn each_helper_has_a_drawer_of_its_own() {
        let drawer = Drawer { helper: "https://ani.example", inside: Box::new(InMemoryStorage::new()) };
        drawer.store("ani_state", "x").unwrap();
        assert_eq!(drawer.retrieve("ani_state").unwrap().as_deref(), Some("x"));
        assert_eq!(drawer.inside.retrieve("ani_state").unwrap(), None);
    }

    /// Says, for each helper, how far Apple lets it: with an account that doesn't exist, "password" is
    /// as far as it goes.
    #[tokio::test]
    #[ignore = "asks the real servers"]
    async fn which_apple_takes() {
        crate::get_ready();
        let nobody = format!("nobody.{}@icloud.com", a_number_of_now());
        for helper in HELPERS {
            let started = std::time::Instant::now();
            let said = how_far(helper, &nobody).await;
            println!("HELPER {helper}: {:?} in {:?}: {said}", crate::setup::word_for(&said), started.elapsed());
        }
    }

    fn a_number_of_now() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    async fn how_far(helper: &'static str, nobody: &str) -> String {
        let storage = Box::new(InMemoryStorage::new());
        let ask = AppleAccount::builder(nobody)
            .anisette_provider(one(helper, storage).unwrap())
            .login("not a password", |_: TwoFactorCallbackParams| async { Ok::<_, Report>(TwoFactorCallbackResponse::Abort) });
        match tokio::time::timeout(Duration::from_secs(60), ask).await {
            Ok(Ok(_)) => "signed in?".to_string(),
            Ok(Err(why)) => crate::setup::plainly(&why),
            Err(_) => "no answer in a minute".to_string(),
        }
    }
}
