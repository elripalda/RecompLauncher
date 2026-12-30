//! Android: its installer asks the player about one app at a time. Two games that finish downloading
//! together would open one question over the other, and one of the two could be left without an
//! answer for good. So each install waits its turn, and the player can cancel one at any point:
//! while it waits, and while Android's question is open or was lost.
//!
//! Only the turns are here, so they're tested on every system; `android.rs` asks Android.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use crate::{Error, Res};
use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::sync::Mutex;

/// Waits its turn (`waiting` is told when there's one before it), then asks. When the player
/// cancels while it's asked, Android is told to call the question off (`call_off`) until it
/// answers. An install Android finished anyway is a finished one.
pub async fn ask<T, A, C>(turn: &Mutex<()>, cancel: &AtomicBool, waiting: impl FnOnce(), ask: impl FnOnce() -> A, call_off: impl Fn() -> C) -> Res<T>
where
    A: Future<Output = Res<T>>,
    C: Future<Output = ()>,
{
    let _turn = match turn.try_lock() {
        Ok(t) => t,
        Err(_) => {
            waiting();
            tokio::select! {
                t = turn.lock() => t,
                _ = cancelled(cancel) => return Err(Error::Cancelled),
            }
        }
    };
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }
    let answer = ask();
    tokio::pin!(answer);
    tokio::select! {
        r = &mut answer => return r,
        _ = cancelled(cancel) => {}
    }
    loop {
        // Again until it answers: one still being handed to Android has no question to call off yet.
        call_off().await;
        tokio::select! {
            r = &mut answer => return r.map_err(|_| Error::Cancelled),
            _ = tokio::time::sleep(Duration::from_secs(1)) => {}
        }
    }
}

async fn cancelled(cancel: &AtomicBool) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use tokio::sync::Notify;

    #[tokio::test]
    async fn the_second_waits_for_the_first_ones_answer() {
        let (turn, no) = (Mutex::new(()), AtomicBool::new(false));
        let (answered, open, waited) = (Notify::new(), AtomicUsize::new(0), AtomicBool::new(false));
        let first = ask(&turn, &no, || panic!("nothing before it"), || async {
            open.fetch_add(1, Ordering::SeqCst);
            answered.notified().await;
            open.fetch_sub(1, Ordering::SeqCst);
            Ok(1)
        }, || async {});
        let second = ask(&turn, &no, || waited.store(true, Ordering::SeqCst), || async {
            assert_eq!(open.load(Ordering::SeqCst), 0);
            Ok(2)
        }, || async {});
        let yes = async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(waited.load(Ordering::SeqCst));
            answered.notify_one();
        };
        let (a, b, _) = tokio::join!(first, second, yes);
        assert_eq!((a.unwrap(), b.unwrap()), (1, 2));
    }

    #[tokio::test]
    async fn one_that_waits_can_be_cancelled_and_is_never_asked() {
        let turn = Mutex::new(());
        let _first = turn.lock().await;
        let stop = AtomicBool::new(true);
        let r: Res<()> = ask(&turn, &stop, || {}, || async { panic!("asked") }, || async {}).await;
        assert!(matches!(r, Err(Error::Cancelled)));
    }

    #[tokio::test]
    async fn a_question_without_an_answer_can_be_cancelled_and_lets_the_next_go() {
        let (turn, stop) = (Mutex::new(()), Arc::new(AtomicBool::new(false)));
        let gone = Notify::new();
        let s = stop.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            s.store(true, Ordering::Relaxed);
        });
        let r: Res<()> = ask(&turn, &stop, || {}, || async {
            gone.notified().await;
            Err(Error::Msg(String::new()))
        }, || async { gone.notify_one() }).await;
        assert!(matches!(r, Err(Error::Cancelled)));
        assert!(turn.try_lock().is_ok());
    }

    #[tokio::test]
    async fn one_android_finished_anyway_is_installed() {
        let (turn, stop) = (Mutex::new(()), Arc::new(AtomicBool::new(false)));
        let done = Notify::new();
        let s = stop.clone();
        let r = ask(&turn, &stop, || {}, || async {
            s.store(true, Ordering::Relaxed);
            done.notified().await;
            Ok(7)
        }, || async { done.notify_one() }).await;
        assert_eq!(r.unwrap(), 7);
    }
}
