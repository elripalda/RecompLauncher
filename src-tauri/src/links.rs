//! Web pages the launcher opens in the player's browser. Each one goes in the trail, and a burst
//! is held back: one player got about 30 browser tabs after a game, and nothing said what had
//! asked for them.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The same page asked for again this soon opens once (a click and a key press at once).
const SAME_PAGE: Duration = Duration::from_secs(3);
/// At most `MOST` pages in this long. Nobody opens more by hand, and something asking again and
/// again is stopped there.
const WINDOW: Duration = Duration::from_secs(30);
const MOST: usize = 5;

/// The pages opened in the last `WINDOW`.
static OPENED: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());

#[derive(Debug, PartialEq)]
pub enum Verdict {
    Open,
    /// The same page is opening already.
    Again,
    /// Too many pages at once.
    Burst,
}

/// Whether `url` may open now, kept in `opened` if it may.
fn judge(opened: &mut Vec<(String, Instant)>, url: &str, now: Instant) -> Verdict {
    opened.retain(|(_, at)| now.saturating_duration_since(*at) < WINDOW);
    if opened.iter().any(|(u, at)| u == url && now.saturating_duration_since(*at) < SAME_PAGE) {
        return Verdict::Again;
    }
    if opened.len() >= MOST {
        return Verdict::Burst;
    }
    opened.push((url.to_string(), now));
    Verdict::Open
}

/// Whether the browser may open `url` now. The trail gets each page, without what follows its
/// path (a sign-in code, a report's text).
pub fn may_open(url: &str) -> Verdict {
    let v = judge(&mut OPENED.lock().unwrap(), url, Instant::now());
    let page = page(url);
    crate::trail::note(match v {
        Verdict::Open => format!("Link: opening {page}"),
        Verdict::Again => format!("Link: {page} asked for again at once, opened once"),
        Verdict::Burst => format!("Link: not opened, {MOST} pages were opened in the last {} s: {page}", WINDOW.as_secs()),
    });
    v
}

/// A page that was let through but didn't open (no browser, say): it no longer counts, so asking
/// again opens it instead of being taken for the same click, and it doesn't use up the burst.
pub fn not_opened(url: &str) {
    forget(&mut OPENED.lock().unwrap(), url);
}

fn forget(opened: &mut Vec<(String, Instant)>, url: &str) {
    if let Some(i) = opened.iter().rposition(|(u, _)| u == url) {
        opened.remove(i);
    }
}

/// The address up to the end of its path, without a name and password before the host
/// (https://name:password@host/): the trail goes into reports people send.
fn page(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let Some((scheme, rest)) = path.split_once("://") else {
        return path.to_string();
    };
    let host_end = rest.find('/').unwrap_or(rest.len());
    let (host, tail) = rest.split_at(host_end);
    let host = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
    format!("{scheme}://{host}{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_page_asked_for_twice_at_once_opens_once() {
        let t = Instant::now();
        let mut o = Vec::new();
        let url = "https://recomplauncher.com/activate?code=ABCD";
        assert_eq!(judge(&mut o, url, t), Verdict::Open);
        assert_eq!(judge(&mut o, url, t + Duration::from_millis(400)), Verdict::Again);
        // Asked for again later (Open the Browser Again): it opens.
        assert_eq!(judge(&mut o, url, t + Duration::from_secs(4)), Verdict::Open);
        // Another page opens right away.
        assert_eq!(judge(&mut o, "https://github.com/elripalda/RecompLauncher", t + Duration::from_secs(4)), Verdict::Open);
    }

    #[test]
    fn a_burst_of_pages_stops_at_five_in_thirty_seconds() {
        let t = Instant::now();
        let mut o = Vec::new();
        let at = |s| t + Duration::from_secs(s);
        for i in 0..5 {
            assert_eq!(judge(&mut o, &format!("https://example.com/{i}"), at(i)), Verdict::Open);
        }
        assert_eq!(judge(&mut o, "https://example.com/5", at(5)), Verdict::Burst);
        // Held back pages don't count.
        assert_eq!(judge(&mut o, "https://example.com/6", at(29)), Verdict::Burst);
        // Once the first one is 30 seconds old, there's room for one more.
        assert_eq!(judge(&mut o, "https://example.com/7", at(30)), Verdict::Open);
        assert_eq!(judge(&mut o, "https://example.com/8", at(30)), Verdict::Burst);
        // A quiet half minute later, a page opens as usual.
        assert_eq!(judge(&mut o, "https://example.com/9", at(70)), Verdict::Open);
    }

    #[test]
    fn the_trail_gets_a_page_without_its_query() {
        assert_eq!(page("https://recomplauncher.com/activate?code=ABCD"), "https://recomplauncher.com/activate");
        assert_eq!(page("https://github.com/a/b/issues/new?title=x&body=y"), "https://github.com/a/b/issues/new");
        assert_eq!(page("https://example.com/readme#install"), "https://example.com/readme");
        assert_eq!(page("https://example.com/"), "https://example.com/");
    }

    #[test]
    fn the_trail_never_gets_a_name_and_password_from_the_address() {
        assert_eq!(page("https://alice:secret@example.com/page?x=1"), "https://example.com/page");
        assert_eq!(page("https://alice@example.com"), "https://example.com");
        assert_eq!(page("https://example.com/a@b"), "https://example.com/a@b");
    }

    #[test]
    fn a_page_that_did_not_open_can_be_asked_for_again_at_once() {
        let t = Instant::now();
        let mut o = Vec::new();
        let url = "https://example.com/star";
        assert_eq!(judge(&mut o, url, t), Verdict::Open);
        forget(&mut o, url);
        assert_eq!(judge(&mut o, url, t + Duration::from_millis(400)), Verdict::Open);
    }
}
