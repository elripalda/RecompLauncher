//! The words of the system's notifications and of the tray, in the launcher's language. The core only
//! has the English, so the window sends the translations once its language is loaded (TRAY_WORDS and
//! NOTICE_WORDS in app.js). A game started from a shortcut has no window: then they stay in English.

use std::collections::HashMap;
use std::sync::RwLock;

static WORDS: RwLock<Option<HashMap<String, String>>> = RwLock::new(None);

pub fn set(words: HashMap<String, String>) {
    *WORDS.write().unwrap() = Some(words);
}

pub fn word(english: &str) -> String {
    WORDS.read().unwrap().as_ref().and_then(|w| w.get(english).cloned()).unwrap_or_else(|| english.to_string())
}

/// A text with names in it: each {name} gets its value.
pub fn fill(english: &str, values: &[(&str, &str)]) -> String {
    values.iter().fold(word(english), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notification_is_in_the_language_the_window_sent() {
        set(HashMap::from([("{game} by {who} is only here for a test".to_string(), "{who} maakte {game}".to_string())]));
        let said = fill("{game} by {who} is only here for a test", &[("game", "Hopper"), ("who", "Ada")]);
        assert_eq!(said, "Ada maakte Hopper");
    }

    #[test]
    fn a_text_the_window_did_not_send_stays_in_english() {
        assert_eq!(fill("{name} is not in any list", &[("name", "Hopper")]), "Hopper is not in any list");
    }
}
