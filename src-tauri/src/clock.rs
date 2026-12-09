//! Time that keeps counting while the PC sleeps.
//!
//! Rust's `Instant`, and so every tokio timer, stops while the PC sleeps on Linux (`CLOCK_MONOTONIC`)
//! and Mac (`CLOCK_UPTIME_RAW`). A six-hour wait begun before a night's sleep still had hours to go
//! in the morning, and a site's five-minute rest after trouble was still on. On Windows `Instant`
//! already counts sleep.
//!
//! Waits and rests that are about the world outside the PC (the website's schedule, a server's rest,
//! how long a DNS answer holds) use this clock: `wait` for waits, `Mark` for rests. Timing of what
//! happens on the PC itself (play time, a download's speed, controller presses) stays on `Instant`.

use std::future::Future;
use std::ops::{Add, Sub};
use std::time::Duration;

/// How often a long wait looks at the clock: one that came due while the PC slept is found within
/// this of waking.
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// How long a wait that came due while the PC slept holds on once it wakes: the network takes a
/// few seconds to come back (Wi-Fi joining again, a new address), and a check sent before that
/// fails and waits a whole round for its next try.
const AFTER_WAKING: Duration = Duration::from_secs(30);
/// A nap that took this much longer than it was asked to had the PC asleep in it (or the launcher
/// stopped, which wants the same). A busy PC is late by far less.
const SLEPT_OVER: Duration = Duration::from_secs(5);

/// A moment on this clock: an `Instant` that counts time asleep.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Mark(sys::Inner);

impl Mark {
    pub fn now() -> Mark {
        Mark(sys::read())
    }

    /// Time since this mark (zero for a mark still ahead).
    pub fn elapsed(self) -> Duration {
        Mark::now().saturating_duration_since(self)
    }

    /// Time from `earlier` to this mark (zero when `earlier` is later).
    pub fn saturating_duration_since(self, earlier: Mark) -> Duration {
        sys::between(earlier.0, self.0)
    }

    /// This mark less `d`, when the clock goes back that far.
    pub fn checked_sub(self, d: Duration) -> Option<Mark> {
        self.0.checked_sub(d).map(Mark)
    }
}

impl Add<Duration> for Mark {
    type Output = Mark;
    fn add(self, d: Duration) -> Mark {
        Mark(self.0 + d)
    }
}

impl Sub<Duration> for Mark {
    type Output = Mark;
    fn sub(self, d: Duration) -> Mark {
        Mark(self.0 - d)
    }
}

/// Linux and Mac: time since the PC started, read from a clock that counts sleep.
#[cfg(any(target_os = "linux", target_os = "android", target_vendor = "apple"))]
mod sys {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    pub type Inner = Duration;

    #[cfg(any(target_os = "linux", target_os = "android"))]
    const COUNTS_SLEEP: libc::clockid_t = libc::CLOCK_BOOTTIME;
    /// Apple's CLOCK_MONOTONIC keeps counting while the Mac sleeps (CLOCK_UPTIME_RAW, which `Instant`
    /// reads, doesn't).
    #[cfg(target_vendor = "apple")]
    const COUNTS_SLEEP: libc::clockid_t = libc::CLOCK_MONOTONIC;

    pub fn read() -> Duration {
        // The first reading (None when the clock isn't there), and when it was taken.
        static FIRST: OnceLock<(Option<Duration>, Instant)> = OnceLock::new();
        // The latest reading handed out, in nanoseconds.
        static LATEST: AtomicU64 = AtomicU64::new(0);
        let &(first, at) = FIRST.get_or_init(|| (counting_sleep(), Instant::now()));
        not_before(&LATEST, on_one_clock(first, counting_sleep, at.elapsed()))
    }

    /// `now`, or the latest reading already handed out when `now` comes before it, as a stand-in
    /// reading can after a sleep (`on_one_clock`): a mark taken later must never read as earlier,
    /// or a failure would look older than the success before it.
    fn not_before(latest: &AtomicU64, now: Duration) -> Duration {
        let nanos = u64::try_from(now.as_nanos()).unwrap_or(u64::MAX);
        let before = latest.fetch_max(nanos, Ordering::Relaxed);
        Duration::from_nanos(before.max(nanos))
    }

    /// Now, on the clock the first read found. Every mark has to come from one clock: the one that
    /// counts sleep starts with the PC and `Instant` with the launcher, so a mark from one held up
    /// against the other would put a rest days away, or end it at once. The clock is there on every
    /// system Rust runs on (Linux 3.2+, macOS 10.12+), and one that's there keeps working. Were it
    /// missing, time since the first read stands in (rests still end, sleep just isn't counted); a
    /// read that failed anyway goes on from the first reading.
    fn on_one_clock(first: Option<Duration>, now: impl FnOnce() -> Option<Duration>, since_first: Duration) -> Duration {
        let Some(first) = first else {
            return since_first;
        };
        now().unwrap_or(first + since_first)
    }

    /// The clock that counts sleep, or None when the system doesn't have it.
    fn counting_sleep() -> Option<Duration> {
        let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        // SAFETY: `t` is a timespec for clock_gettime to fill in.
        if unsafe { libc::clock_gettime(COUNTS_SLEEP, &mut t) } != 0 {
            return None;
        }
        Some(Duration::new(t.tv_sec as u64, t.tv_nsec as u32))
    }

    pub fn between(earlier: Duration, later: Duration) -> Duration {
        later.saturating_sub(earlier)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const DAY: Duration = Duration::from_secs(86_400);
        const TEN_MINUTES: Duration = Duration::from_secs(600);

        #[test]
        fn the_clock_that_counts_sleep_is_read_while_it_works() {
            assert_eq!(on_one_clock(Some(3 * DAY), || Some(3 * DAY + TEN_MINUTES), TEN_MINUTES), 3 * DAY + TEN_MINUTES);
        }

        #[test]
        fn a_read_that_fails_goes_on_from_the_first_reading_not_from_zero() {
            assert_eq!(on_one_clock(Some(3 * DAY), || None, TEN_MINUTES), 3 * DAY + TEN_MINUTES);
        }

        #[test]
        fn without_the_clock_marks_count_from_the_first_read_even_if_it_turns_up() {
            assert_eq!(on_one_clock(None, || Some(3 * DAY), TEN_MINUTES), TEN_MINUTES);
        }

        #[test]
        fn a_reading_before_one_handed_out_reads_as_that_one() {
            let latest = AtomicU64::new(DAY.as_nanos() as u64);
            assert_eq!(not_before(&latest, TEN_MINUTES), DAY);
        }

        #[test]
        fn a_later_reading_moves_the_clock_on() {
            let latest = AtomicU64::new(TEN_MINUTES.as_nanos() as u64);
            assert_eq!(not_before(&latest, DAY), DAY);
            assert_eq!(latest.load(Ordering::Relaxed), DAY.as_nanos() as u64);
        }
    }
}

/// Windows: `Instant` reads QueryPerformanceCounter, which counts sleep already.
#[cfg(not(any(target_os = "linux", target_os = "android", target_vendor = "apple")))]
mod sys {
    use std::time::{Duration, Instant};

    pub type Inner = Instant;

    pub fn read() -> Instant {
        Instant::now()
    }

    pub fn between(earlier: Instant, later: Instant) -> Duration {
        later.saturating_duration_since(earlier)
    }
}

/// Waits `d` of real time, counting any time the PC sleeps meanwhile. A wait that came due while it
/// slept ends `AFTER_WAKING` after the look that finds it awake again.
pub async fn wait(d: Duration) {
    let began = Mark::now();
    wait_on(d, || began.elapsed(), LOOK_EVERY, tokio::time::sleep).await
}

/// `wait`, on any clock and any way of napping: naps of up to `every` until `clock` reads `d`.
async fn wait_on<F: Future<Output = ()>>(d: Duration, clock: impl Fn() -> Duration, every: Duration, mut nap: impl FnMut(Duration) -> F) {
    let due = clock().saturating_add(d);
    loop {
        let before = clock();
        let left = due.saturating_sub(before);
        if left.is_zero() {
            return;
        }
        let asked = left.min(every);
        nap(asked).await;
        let now = clock();
        if now >= due && now.saturating_sub(before) > asked + SLEPT_OVER {
            nap(AFTER_WAKING).await;
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::FutureExt;
    use std::cell::{Cell, RefCell};

    const HOUR: Duration = Duration::from_secs(3600);

    /// A wait of `d` on a pretend PC whose clock moves only by its naps, except that after `asleep_at`
    /// of naps it sleeps for `asleep_for` (the clock jumps, as the real one does on waking). Returns
    /// each nap, and the time the wait spent napping.
    fn waited(d: Duration, asleep_at: Duration, asleep_for: Duration) -> (Vec<Duration>, Duration) {
        let clock = Cell::new(Duration::ZERO);
        let (naps, awake, slept) = (RefCell::new(Vec::new()), Cell::new(Duration::ZERO), Cell::new(false));
        let nap = |n: Duration| {
            naps.borrow_mut().push(n);
            awake.set(awake.get() + n);
            clock.set(clock.get() + n);
            if !slept.get() && awake.get() >= asleep_at {
                slept.set(true);
                clock.set(clock.get() + asleep_for);
            }
            std::future::ready(())
        };
        wait_on(d, || clock.get(), LOOK_EVERY, nap).now_or_never().expect("pretend naps end at once");
        (naps.into_inner(), awake.get())
    }

    #[test]
    fn a_wait_on_a_pc_that_stays_awake_lasts_its_whole_length() {
        let (naps, awake) = waited(6 * HOUR, Duration::MAX, Duration::ZERO);
        assert_eq!(awake, 6 * HOUR);
        // One look a minute, no more.
        assert_eq!(naps.len(), 360);
        assert!(naps.iter().all(|n| *n <= LOOK_EVERY));
    }

    #[test]
    fn a_wait_that_came_due_in_the_night_ends_half_a_minute_after_waking() {
        // Six hours to wait; two hours in, the PC sleeps for eight.
        let (naps, awake) = waited(6 * HOUR, 2 * HOUR, 8 * HOUR);
        assert_eq!(awake, 2 * HOUR + AFTER_WAKING);
        assert_eq!(naps.last(), Some(&AFTER_WAKING));
    }

    #[test]
    fn a_nap_that_ends_a_little_late_isnt_taken_for_sleep() {
        // A busy PC: the last nap ends two seconds late.
        let (naps, _) = waited(Duration::from_secs(10), Duration::from_secs(10), Duration::from_secs(2));
        assert_eq!(naps, vec![Duration::from_secs(10)]);
    }

    #[test]
    fn a_short_sleep_takes_only_its_own_length_off_the_wait() {
        // Six hours to wait; one hour in, the PC sleeps for two: four hours awake in all.
        let (_, awake) = waited(6 * HOUR, HOUR, 2 * HOUR);
        assert!(awake >= 4 * HOUR - LOOK_EVERY && awake <= 4 * HOUR + LOOK_EVERY, "waited {awake:?} awake");
    }

    #[test]
    fn a_wait_shorter_than_a_minute_is_one_nap() {
        assert_eq!(waited(Duration::from_secs(10), Duration::MAX, Duration::ZERO).0, vec![Duration::from_secs(10)]);
    }

    #[test]
    fn a_wait_of_nothing_ends_at_once() {
        assert!(waited(Duration::ZERO, Duration::MAX, Duration::ZERO).0.is_empty());
    }

    #[test]
    fn marks_move_on_with_real_time() {
        let a = Mark::now();
        std::thread::sleep(Duration::from_millis(50));
        let b = Mark::now();
        assert!(b.saturating_duration_since(a) >= Duration::from_millis(50), "{a:?} then {b:?}");
        assert!(b.saturating_duration_since(a) < Duration::from_secs(5), "{a:?} then {b:?}");
    }

    #[test]
    fn a_mark_plus_time_is_that_much_later() {
        let a = Mark::now();
        let later = a + Duration::from_secs(300);
        assert!(later > a);
        assert_eq!(later.saturating_duration_since(a), Duration::from_secs(300));
    }

    #[test]
    fn taking_the_time_away_again_gives_the_same_mark() {
        let later = Mark::now() + Duration::from_secs(300);
        assert_eq!(later - Duration::from_secs(300) + Duration::from_secs(300), later);
        assert_eq!(later.checked_sub(Duration::from_secs(300)).map(|m| m + Duration::from_secs(300)), Some(later));
    }

    #[test]
    fn time_since_a_later_mark_is_zero() {
        let a = Mark::now();
        assert_eq!(a.saturating_duration_since(a + Duration::from_secs(1)), Duration::ZERO);
        assert_eq!((a + HOUR).elapsed(), Duration::ZERO);
    }

    #[tokio::test]
    async fn a_real_wait_ends() {
        let a = Mark::now();
        wait(Duration::from_millis(30)).await;
        assert!(a.elapsed() >= Duration::from_millis(30));
    }
}
