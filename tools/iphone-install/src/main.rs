//! Puts RecompLauncher on an iPhone or iPad from a computer.
//!
//! The launcher starts this and talks to it in lines of JSON: one order per line in, one line per
//! thing that happens out. It signs the player in with Apple (the password goes to Apple and nowhere
//! else, and is never kept), signs the app for their device, installs it over the cable, and leaves
//! the certificate it was signed with in the app, so games are ready the first time it opens.
//!
//! In:  {"do":"look"}  (every order can say which iPhone it's for: "phone":"its id")
//!      {"do":"install","ipa":"…","email":"…","password":"…","keep":true}
//!      {"do":"renew","ipa":"…"}  {"do":"forget"}  {"do":"stop"}
//!      {"do":"games"}  {"do":"send","game":"its id","files":["path",…]}
//!      {"do":"code","value":"123456"}  {"do":"text-me","id":1}  {"do":"send-again"}
//!      {"do":"replace","id":"…"}  {"do":"keep"}
//! Out: {"phone":null,"email":"…"} or {"phone":{"id":"…","name":"…","ios":"27.1","cable":true,"ready":"yes|trust|locked|refused"}}
//!      {"step":"sign-in|sign|install|finish","pct":40}
//!      {"ask":"code","wrong":false,"texted":false,"pick":false,"numbers":[{"id":1,"last":"12"}]}
//!      {"ask":"replace","certificates":[{"id":"…","name":"AltStore"}]}
//!      {"done":{"free":true,"until":1829000000,"trusted":false,"developer_mode":false}}
//!      {"games":null}  (no RecompLauncher there) or {"games":[{"id":"…","name":"…","files":[{"name":"…","size":1}]}]}
//!      {"sending":"game","pct":40}  {"sent":{"game":"…","files":[…]}}
//!      {"log":"…"}  (for the launcher's log)
//!      {"error":"password|code|busy|no-phone|…","detail":"…"}  (with "game":"…" for a send)

mod apple;
mod games;
mod helpers;
mod phone;
mod setup;
#[cfg(test)]
mod stand_in;

use serde_json::{json, Value};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{mpsc, Mutex};

/// What the player answers while an install waits for them.
pub type Answers = Arc<Mutex<mpsc::UnboundedReceiver<Value>>>;

pub fn say(line: Value) {
    println!("{line}");
}

/// A line for the launcher's log, which a player sends along with a report.
pub fn log(line: String) {
    say(json!({ "log": line }));
}

/// The player's next answer among the ones a question takes. Null when none is coming any more.
pub async fn ask(answers: &Answers, takes: &[&str]) -> Value {
    let mut from = answers.lock().await;
    while let Some(a) = from.recv().await {
        if takes.contains(&a["do"].as_str().unwrap_or("")) {
            return a;
        }
    }
    Value::Null
}

/// The iPhone an order is for, "" when it doesn't say.
fn on(order: &Value) -> &str {
    order["phone"].as_str().unwrap_or("")
}

async fn send(order: Value) {
    match games::send(&order).await {
        Ok(sent) => say(json!({ "sent": sent })),
        Err(why) => say(json!({ "error": why.word, "detail": why.detail, "game": order["game"] })),
    }
}

/// What talking to Apple needs before the first word: reasons that can be read, and what secures the
/// connection, which nothing below sets up unless an iPhone was talked to first.
pub fn get_ready() {
    let _ = isideload::init();
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[tokio::main]
async fn main() {
    get_ready();
    let (tx, rx) = mpsc::unbounded_channel();
    let answers: Answers = Arc::new(Mutex::new(rx));
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let mut job: Option<tokio::task::JoinHandle<()>> = None;
    // The launcher closing ends the lines, and this with them.
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(order) = serde_json::from_str::<Value>(&line) else { continue };
        let busy = job.as_ref().is_some_and(|j| !j.is_finished());
        match order["do"].as_str().unwrap_or("") {
            "look" => say(json!({ "phone": phone::look(on(&order)).await, "email": apple::who() })),
            "games" if !busy => say(json!({ "games": games::list(on(&order)).await })),
            "forget" => apple::forget(),
            "stop" if busy => {
                if let Some(j) = job.take() {
                    j.abort();
                }
                say(json!({ "error": "stopped" }));
            }
            "install" | "renew" if !busy => {
                // Answers to a question from before aren't for this one.
                while answers.lock().await.try_recv().is_ok() {}
                let answers = answers.clone();
                job = Some(tokio::spawn(async move {
                    match setup::install(&order, answers).await {
                        Ok(done) => say(json!({ "done": done })),
                        Err(why) => say(json!({ "error": why.word, "detail": why.detail })),
                    }
                }));
            }
            "send" if !busy => job = Some(tokio::spawn(send(order))),
            "code" | "text-me" | "send-again" | "replace" | "keep" => {
                let _ = tx.send(order);
            }
            _ => {}
        }
    }
}
