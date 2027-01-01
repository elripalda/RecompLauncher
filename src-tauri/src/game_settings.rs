//! A game's settings, changed in the window (settings-draft.js): the rows it shows, what they show
//! with the player's changes (game_settings_try), and writing all of them in one go
//! (set_game_settings). Both make the same changes on a copy of the game in memory, so Save writes
//! what the rows showed, and a change the game can't take stops all of them before anything is
//! written.

use crate::library::{Installed, LookAmount};
use crate::profile::Profile;
use crate::{inputs, looks, App, BindNow, BindRow, Error, Res, SetupOption, SliderNow};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State};

/// One changed row.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Change {
    Choice { setting: String, choice: usize },
    Slider { setting: String, value: f64 },
    /// The keys of one action, by the names the rows show. `pressed`: the place of a key the player
    /// just pressed, which has the launcher's name until the game's own name for it is known.
    Keys {
        setting: String,
        action: String,
        keys: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pressed: Option<usize>,
    },
    /// Every action of a key bindings list on the game's own keys.
    Defaults { setting: String },
    Look { look: String },
    Amount { amount: u8 },
}

impl Change {
    /// The setting it changes, and which action of it. A shader's have no setting.
    fn row(&self) -> (&str, &str) {
        match self {
            Change::Choice { setting, .. } | Change::Slider { setting, .. } | Change::Defaults { setting } => (setting, ""),
            Change::Keys { setting, action, .. } => (setting, action),
            Change::Look { .. } => ("", "look"),
            Change::Amount { .. } => ("", "amount"),
        }
    }

    /// `older`, on the same row, no longer counts.
    fn replaces(&self, older: &Change) -> bool {
        let all_of_it = matches!(self, Change::Defaults { .. }) && self.row().0 == older.row().0;
        all_of_it || self.row() == older.row()
    }
}

/// What the rows show with the changes, and the changes that make a difference: one put back to
/// what the game has isn't one of them, and Reset to Default is every action it changes.
#[derive(Serialize)]
pub(crate) struct Tried {
    settings: Vec<SetupOption>,
    changes: Vec<Change>,
}

/// An installed game, as it is or with changes that aren't saved.
#[derive(Clone)]
struct Game {
    g: Installed,
    /// None for a game the launcher can't set up: only a shader can be changed.
    p: Option<Profile>,
}

fn msg(why: impl Into<String>) -> Error {
    Error::Msg(why.into())
}

fn no_profile() -> Error {
    Error::Msg("The launcher can't set this game up yet.".into())
}

/// The rows of a game's settings.
pub(crate) fn rows(p: &Profile, g: &Installed) -> Vec<SetupOption> {
    let now = p.current(&g.path, &g.picks);
    p.settings
        .iter()
        .zip(now)
        .map(|(s, (i, applies))| {
            // On Match My Screen, and the screen's size is also one of the listed ones: Match My Screen.
            let last = s.choices.len().saturating_sub(1);
            let same_as_last = s.choices.get(i).is_some_and(|c| c.set == s.choices[last].set);
            let fits_screen = s.screen.is_some() && g.screen_fit.contains(&s.id) && same_as_last;
            SetupOption {
                id: s.id.clone(),
                label: s.label.clone(),
                help: s.help.clone(),
                choices: s.choices.iter().map(|c| c.label.clone()).collect(),
                current: if fits_screen { last } else { i },
                applies,
                group: s.group.trim().to_string(),
                advanced: p.is_advanced(s),
                slider: s.slider.as_ref().map(|sl| SliderNow { min: sl.min, max: sl.max, step: sl.step(), value: p.slider_now(s, &g.path).unwrap_or_default() }),
                own: p.own_value(s, &g.path),
                screen: s.screen.clone(),
                bindings: s.bindings.as_ref().map(|b| BindNow {
                    max: b.max(),
                    changed: p.bindings_changed(s, &g.path),
                    actions: b.actions.iter().zip(p.bindings_now(s, &g.path)).map(|(a, keys)| BindRow { label: a.label.clone(), key: a.key.clone(), keys, pad: a.pad }).collect(),
                }),
            }
        })
        .collect()
}

impl Game {
    /// `recomp`: the games of one recomp share its settings file, so they're changed under its id.
    fn installed(st: &App, recomp: &str) -> Res<Game> {
        let g = st.lib.lock().unwrap().installed.get(recomp).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        let p = crate::profile_of(st, recomp, &g);
        Ok(Game { g, p })
    }

    fn rows(&self) -> Vec<SetupOption> {
        self.p.as_ref().map(|p| rows(p, &self.g)).unwrap_or_default()
    }

    fn with(&self, changes: &[Change]) -> Res<Game> {
        let mut game = self.clone();
        changes.iter().try_for_each(|c| game.change(c))?;
        Ok(game)
    }

    fn change(&mut self, change: &Change) -> Res<()> {
        match change {
            Change::Look { look } => self.change_look(look),
            Change::Amount { amount } => {
                self.g.look_amount = LookAmount((*amount).min(100));
                Ok(())
            }
            Change::Choice { setting, choice } => self.change_choice(setting, *choice),
            Change::Slider { setting, value } => {
                let p = self.p.as_mut().ok_or_else(no_profile)?;
                p.change_slider(&self.g.path, setting, *value).map_err(msg)?;
                self.g.slider_vals = p.slider_vals.clone();
                Ok(())
            }
            Change::Keys { setting, action, keys, pressed } => {
                let p = self.p.as_mut().ok_or_else(no_profile)?;
                p.change_keys(&self.g.path, setting, action, keys, *pressed).map_err(msg)
            }
            Change::Defaults { .. } => self.spelled_out(change)?.iter().try_for_each(|c| self.change(c)),
        }
    }

    fn change_look(&mut self, look: &str) -> Res<()> {
        if !look.is_empty() && looks::find(look).is_none() {
            return Err(Error::Msg("That shader isn't one the launcher has.".into()));
        }
        self.g.look = look.into();
        Ok(())
    }

    fn change_choice(&mut self, setting: &str, choice: usize) -> Res<()> {
        let p = self.p.as_mut().ok_or_else(no_profile)?;
        p.change_choice(&self.g.path, setting, choice).map_err(msg)?;
        let s = p.setting(setting).map_err(msg)?;
        // Match My Screen is remembered, so it follows the monitor; any other choice stops that.
        self.g.screen_fit.retain(|k| k != setting);
        if s.screen.is_some() && choice + 1 == s.choices.len() {
            self.g.screen_fit.push(setting.into());
            self.g.screen_size = crate::screen_now().map(|(w, h)| format!("{w}x{h}")).unwrap_or_default();
        }
        if s.target == "args" {
            self.g.picks.insert(setting.into(), choice);
        }
        Ok(())
    }

    /// Reset to Default as the keys it changes. Any other change is itself.
    fn spelled_out(&self, change: &Change) -> Res<Vec<Change>> {
        let Change::Defaults { setting } = change else { return Ok(vec![change.clone()]) };
        let keys = self.p.as_ref().ok_or_else(no_profile)?.keys_to_reset(&self.g.path, setting).map_err(msg)?;
        Ok(keys.into_iter().map(|(action, keys)| Change::Keys { setting: setting.clone(), action, keys, pressed: None }).collect())
    }

    /// The last change of each row.
    fn one_per_row(&self, changes: &[Change]) -> Res<Vec<Change>> {
        let mut out: Vec<Change> = vec![];
        for c in changes {
            out.retain(|older| !c.replaces(older));
            out.extend(self.spelled_out(c)?);
        }
        Ok(out)
    }

    fn try_changes(&self, changes: &[Change]) -> Res<Tried> {
        let after = self.with(changes)?;
        let (was, settings) = (self.rows(), after.rows());
        let all: Vec<Change> = self.one_per_row(changes)?.into_iter().map(|c| as_named(c, &settings)).collect();
        let differs = |c: &&Change| self.shown(c, &was) != after.shown(c, &settings);
        let changed: Vec<Change> = all.iter().filter(differs).cloned().collect();
        // Settings can share a key: a row that ends up where it was can still have changed another.
        let enough = values(&self.with(&changed)?.rows()) == values(&settings);
        Ok(Tried { settings, changes: if enough { changed } else { all } })
    }

    fn in_a_file(&self, change: &Change) -> bool {
        let setting = self.p.as_ref().and_then(|p| p.setting(change.row().0).ok());
        setting.is_some_and(|s| s.target != "args")
    }

    /// Writes the settings files, and gives back the game as it is then.
    fn write(&self, changes: &[Change]) -> Res<Game> {
        let mut game = self.clone();
        if let Some(p) = game.p.as_mut().filter(|_| changes.iter().any(|c| self.in_a_file(c))) {
            let copy = inputs::main_path(p, &self.g);
            p.change_to_prepared(&self.g.path, copy.as_deref());
            game.g.input_written = p.input_paths.clone();
        }
        let after = game.with(changes)?;
        if let Some(p) = &after.p {
            p.write_changes().map_err(msg)?;
        }
        Ok(after)
    }

    /// What the row of a change shows.
    fn shown(&self, change: &Change, rows: &[SetupOption]) -> Value {
        let row = |id: &str| rows.iter().find(|r| r.id == id);
        match change {
            Change::Look { .. } => json!(self.g.look),
            Change::Amount { .. } => json!(self.g.look_amount),
            Change::Choice { setting, .. } => json!(row(setting).map(|r| (r.current, &r.own, self.picked(setting)))),
            Change::Slider { setting, .. } => json!(row(setting).and_then(|r| r.slider.as_ref()).map(|s| &s.value)),
            Change::Keys { setting, action, .. } => json!(keys_shown(rows, setting, action)),
            Change::Defaults { .. } => Value::Null,
        }
    }

    /// The choice the game really has. A row shows its first one when the game has none of them (a
    /// size of its own, an option never picked), and picking that one is a change.
    fn picked(&self, setting: &str) -> Option<Value> {
        let p = self.p.as_ref()?;
        let s = p.setting(setting).ok()?;
        if s.target == "args" {
            let args = &s.choices.get(*self.g.picks.get(setting)?)?.args;
            return (!args.is_empty()).then(|| json!(args));
        }
        s.choice_in(&p.config_file(&s.target, &self.g.path)?).map(|i| json!(i))
    }
}

/// A change of keys by the names the rows show, so they're the same when the page sends them again.
fn as_named(change: Change, rows: &[SetupOption]) -> Change {
    let Change::Keys { setting, action, .. } = &change else { return change };
    let Some(keys) = keys_shown(rows, setting, action) else { return change };
    Change::Keys { setting: setting.clone(), action: action.clone(), keys: keys.clone(), pressed: None }
}

fn keys_shown<'a>(rows: &'a [SetupOption], setting: &str, action: &str) -> Option<&'a Vec<String>> {
    let bindings = rows.iter().find(|r| r.id == setting)?.bindings.as_ref()?;
    bindings.actions.iter().find(|a| a.key == action).map(|a| &a.keys)
}

/// What all the rows show.
fn values(rows: &[SetupOption]) -> Vec<Value> {
    rows.iter().map(|r| json!([r.current, r.own, r.applies, r.slider.as_ref().map(|s| &s.value), r.bindings])).collect()
}

/// What a game's settings show with changes that aren't saved. Writes nothing.
#[tauri::command(async)]
pub(crate) fn game_settings_try(app: AppHandle, st: State<'_, App>, id: String, changes: Vec<Change>) -> Res<Tried> {
    crate::read_screen(&app);
    Game::installed(&st, &crate::recomp_of(&st, &id))?.try_changes(&changes)
}

/// Save: writes all the changes of a game's settings, or none of them.
#[tauri::command(async)]
pub(crate) fn set_game_settings(app: AppHandle, st: State<'_, App>, id: String, changes: Vec<Change>) -> Res<()> {
    crate::read_screen(&app);
    save(&st, &id, &changes)
}

fn save(st: &App, id: &str, changes: &[Change]) -> Res<()> {
    // Not while the game runs or starts, and it can't start while its files are written.
    let _turn = crate::cloud::reserve_sync(st, id)?;
    let recomp = crate::recomp_of(st, id);
    let game = Game::installed(st, &recomp)?;
    // One that can't be made is found here, before anything is written.
    let changes = game.try_changes(changes)?.changes;
    if changes.is_empty() {
        return Ok(());
    }
    let after = game.write(&changes)?.g;
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&recomp) {
        x.picks = after.picks;
        x.screen_fit = after.screen_fit;
        x.screen_size = after.screen_size;
        x.slider_vals = after.slider_vals;
        x.look = after.look;
        x.input_written = after.input_written;
        x.look_amount = after.look_amount;
    }
    st.save();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Library;
    use std::path::PathBuf;

    const PROFILE: &str = r#"{
  "format": 1,
  "config": [{ "id": "main", "format": "ini", "file": [{ "path": "{install}/hopper.ini" }], "new": { "lang": "en" } }],
  "settings": [
    { "id": "fps", "label": "Frame Rate", "choices": [
      { "label": "30", "set": { "fps": "30" } }, { "label": "60", "set": { "fps": "60" } }, { "label": "120", "set": { "fps": "120" } }] },
    { "id": "volume", "label": "Volume", "slider": { "min": 0, "max": 1, "step": 0.1, "format": "%.2f" } },
    { "id": "preset", "label": "Preset", "choices": [
      { "label": "Low", "set": { "shadows": "0", "water": "0" } }, { "label": "High", "set": { "shadows": "1", "water": "1" } }] },
    { "id": "shadows", "label": "Shadows", "choices": [
      { "label": "Off", "set": { "shadows": "0" } }, { "label": "On", "set": { "shadows": "1" } }] },
    { "id": "water", "label": "Water", "choices": [
      { "label": "Off", "set": { "water": "0" } }, { "label": "On", "set": { "water": "1" } }] },
    { "id": "keys", "label": "Keyboard", "bindings": { "separator": "|", "max": 2, "names": { "J": "K", "K": "L" }, "actions": [
      { "label": "Jump", "key": "jump" }, { "label": "Run", "key": "run" }] }, "defaults": { "jump": "Space", "run": "Shift" } },
    { "id": "skip", "label": "Intro", "in": "args", "choices": [{ "label": "Play" }, { "label": "Skip", "args": ["--skip"] }] },
    { "id": "fov", "label": "Field of View", "in": "args", "args": ["--fov", "{value}"], "slider": { "min": 60, "max": 120, "step": 5, "format": "%d" } }
  ]
}"#;
    const FILE: &str = "fps=30\nvolume=0.5\nshadows=0\nwater=0\njump=Space\nrun=Shift\n";

    struct Fixture {
        dir: PathBuf,
        st: App,
        id: String,
    }

    impl Fixture {
        /// Its own id for each test: the games that start are one list for the whole test program.
        fn new(id: &str) -> Fixture {
            let f = Fixture::without_a_file(id);
            std::fs::write(f.dir.join("hopper.ini"), FILE).unwrap();
            f
        }

        fn without_a_file(id: &str) -> Fixture {
            let dir = std::env::temp_dir().join(format!("rl-{id}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("recomplauncher.json"), PROFILE).unwrap();
            let mut lib = Library::default();
            lib.installed.insert(id.into(), Installed { id: id.into(), name: "Hopper".into(), path: dir.clone(), local: true, ..Default::default() });
            let st = crate::tests::app_in(&dir, lib);
            Fixture { dir, st, id: id.into() }
        }

        fn write_profile(&self, text: &str) {
            std::fs::write(self.dir.join("recomplauncher.json"), text).unwrap();
        }

        fn text(&self) -> String {
            std::fs::read_to_string(self.dir.join("hopper.ini")).unwrap_or_default()
        }

        fn game(&self) -> Installed {
            self.st.lib.lock().unwrap().installed[&self.id].clone()
        }

        fn save(&self, changes: &[Change]) -> Result<(), String> {
            said(save(&self.st, &self.id, changes))
        }

        fn tried(&self, changes: &[Change]) -> Tried {
            Game::installed(&self.st, &self.id).unwrap().try_changes(changes).unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn said(got: Res<()>) -> Result<(), String> {
        got.map_err(|e| e.to_string())
    }

    fn choice(setting: &str, choice: usize) -> Change {
        Change::Choice { setting: setting.into(), choice }
    }

    fn slider(setting: &str, value: f64) -> Change {
        Change::Slider { setting: setting.into(), value }
    }

    fn keys(action: &str, keys: &[&str]) -> Change {
        Change::Keys { setting: "keys".into(), action: action.into(), keys: keys.iter().map(|k| k.to_string()).collect(), pressed: None }
    }

    fn press(action: &str, names: &[&str], at: usize) -> Change {
        let Change::Keys { setting, action, keys, .. } = keys(action, names) else { unreachable!() };
        Change::Keys { setting, action, keys, pressed: Some(at) }
    }

    fn defaults() -> Change {
        Change::Defaults { setting: "keys".into() }
    }

    fn look(look: &str) -> Change {
        Change::Look { look: look.into() }
    }

    #[test]
    fn several_changes_are_saved_at_once() {
        let f = Fixture::new("gs-several");
        f.save(&[choice("fps", 2), slider("volume", 0.8), press("jump", &["Space", "W"], 1), choice("skip", 1), slider("fov", 93.0)]).unwrap();
        assert_eq!(f.text(), "fps=120\nvolume=0.80\nshadows=0\nwater=0\njump=Space|W\nrun=Shift\n");
        assert_eq!(f.game().picks["skip"], 1);
        assert_eq!(f.game().slider_vals["fov"], "95");
    }

    #[test]
    fn one_bad_value_among_good_ones_writes_nothing() {
        let f = Fixture::new("gs-bad");
        let why = f.save(&[choice("fps", 2), choice("skip", 1), choice("shadows", 7)]).unwrap_err();
        assert_eq!(why, "That isn't one of its choices.");
        assert_eq!(f.text(), FILE);
        assert!(f.game().picks.is_empty());
    }

    #[test]
    fn a_refused_save_doesnt_make_the_settings_file() {
        let f = Fixture::without_a_file("gs-bad-new");
        f.save(&[choice("fps", 2), slider("volume", f64::NAN)]).unwrap_err();
        assert!(!f.dir.join("hopper.ini").exists());
    }

    #[test]
    fn the_first_save_also_writes_what_a_new_file_needs() {
        let f = Fixture::without_a_file("gs-new");
        f.save(&[choice("fps", 1)]).unwrap();
        assert_eq!(f.text(), "lang=en\nfps=60\n");
    }

    #[test]
    fn a_change_on_the_command_line_leaves_the_settings_file_alone() {
        let f = Fixture::without_a_file("gs-args");
        f.save(&[choice("skip", 1)]).unwrap();
        assert!(!f.dir.join("hopper.ini").exists());
    }

    #[test]
    fn a_file_that_cant_be_written_keeps_the_library_as_it_was() {
        let f = Fixture::without_a_file("gs-unwritable");
        std::fs::create_dir_all(f.dir.join("hopper.ini")).unwrap();
        let why = f.save(&[choice("fps", 2), choice("skip", 1)]).unwrap_err();
        assert!(why.starts_with("Couldn't save its settings: "), "{why}");
        assert!(f.game().picks.is_empty());
    }

    #[test]
    fn nothing_is_saved_while_the_game_runs() {
        let f = Fixture::new("gs-runs");
        f.st.pids.lock().unwrap().insert("gs-runs".into(), Default::default());
        assert_eq!(f.save(&[choice("fps", 2), look("sharp")]).unwrap_err(), crate::CLOSE_FIRST);
        assert_eq!(f.text(), FILE);
        assert_eq!(f.game().look, "");
    }

    #[test]
    fn nothing_is_saved_while_the_game_starts() {
        let f = Fixture::new("gs-starts");
        let _starting = crate::mark_starting(&f.st, "gs-starts").unwrap().unwrap();
        assert_eq!(f.save(&[choice("fps", 2)]).unwrap_err(), crate::STARTING_OR_SAVES);
        assert_eq!(f.text(), FILE);
    }

    #[test]
    fn trying_changes_shows_them_and_writes_nothing() {
        let f = Fixture::new("gs-try");
        let got = f.tried(&[choice("fps", 2), slider("volume", 0.8)]);
        assert_eq!(got.settings[0].current, 2);
        assert_eq!(got.settings[1].slider.as_ref().unwrap().value, "0.80");
        assert_eq!(got.changes, [choice("fps", 2), slider("volume", 0.8)]);
        assert_eq!(f.text(), FILE);
    }

    #[test]
    fn a_row_put_back_is_no_change() {
        let f = Fixture::new("gs-back");
        // The game wrote 0.5, the launcher would write 0.50.
        let got = f.tried(&[choice("fps", 0), slider("volume", 0.5), keys("jump", &["Space"]), choice("skip", 0), look("")]);
        assert!(got.changes.is_empty(), "{:?}", got.changes);
    }

    #[test]
    fn a_slider_put_back_on_a_32_bit_number_is_no_change() {
        let f = Fixture::new("gs-back-32");
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("volume=0.5", "volume=0.800000011920929")).unwrap();
        assert!(f.tried(&[slider("volume", 0.8)]).changes.is_empty());
        assert_eq!(f.tried(&[slider("volume", 0.9)]).changes, [slider("volume", 0.9)]);
    }

    #[test]
    fn a_slider_with_text_around_its_number_changes() {
        let f = Fixture::new("gs-text-around");
        f.write_profile(&PROFILE.replace("%.2f", "%.1fx"));
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("volume=0.5", "volume=0.5x")).unwrap();
        assert!(f.tried(&[slider("volume", 0.5)]).changes.is_empty());
        assert_eq!(f.tried(&[slider("volume", 0.6)]).changes, [slider("volume", 0.6)]);
    }

    #[test]
    fn a_very_small_step_is_a_change() {
        let f = Fixture::new("gs-small-step");
        f.write_profile(&PROFILE.replace(r#""step": 0.1, "format": "%.2f""#, r#""step": 0.0000001, "format": "%.7f""#));
        assert_eq!(f.tried(&[slider("volume", 0.5000001)]).changes, [slider("volume", 0.5000001)]);
    }

    #[test]
    fn the_first_choice_is_a_change_when_the_game_has_none_of_them() {
        let f = Fixture::new("gs-none-of-them");
        // Low and High set both keys alike: the row shows Low for this.
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("water=0", "water=1")).unwrap();
        assert_eq!(f.tried(&[choice("preset", 0)]).changes, [choice("preset", 0)]);
    }

    #[test]
    fn a_command_line_choice_never_picked_is_a_change_when_it_has_arguments() {
        let f = Fixture::new("gs-never-picked");
        f.write_profile(&PROFILE.replace(r#"{ "label": "Play" }"#, r#"{ "label": "Play", "args": ["--intro"] }"#));
        assert_eq!(f.tried(&[choice("skip", 0)]).changes, [choice("skip", 0)]);
    }

    #[test]
    fn a_save_that_fails_leaves_out_what_the_game_needs_too() {
        let f = Fixture::new("gs-needs");
        let two = r#""always": { "mode": "1" } }, { "id": "video", "format": "ini", "file": [{ "path": "{install}/video.ini" }] }]"#;
        let profile = PROFILE.replace(r#""new": { "lang": "en" } }]"#, two).replace(r#""label": "Shadows","#, r#""label": "Shadows", "in": "video","#);
        f.write_profile(&profile);
        // A folder has the second file's name.
        std::fs::create_dir_all(f.dir.join("video.ini")).unwrap();
        f.save(&[choice("fps", 2), choice("shadows", 1)]).unwrap_err();
        assert_eq!(f.text(), FILE);
    }

    #[test]
    fn a_32_bit_number_shows_short_while_a_change_waits() {
        let f = Fixture::new("gs-short-32");
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("volume=0.5", "volume=0.800000011920929")).unwrap();
        let rows = f.tried(&[choice("fps", 2)]).settings;
        let volume = rows.into_iter().find(|r| r.id == "volume").and_then(|r| r.slider).unwrap();
        assert_eq!(volume.value, "0.80");
    }

    #[test]
    fn changes_that_also_change_another_row_are_kept() {
        let f = Fixture::new("gs-shared");
        // Both rows look as before, and Water, which the preset turned on, doesn't.
        let got = f.tried(&[choice("preset", 1), choice("shadows", 0)]);
        assert_eq!(got.changes, [choice("preset", 1), choice("shadows", 0)]);
        f.save(&got.changes).unwrap();
        assert!(f.text().contains("shadows=0\nwater=1\n"), "{}", f.text());
    }

    #[test]
    fn a_pressed_key_gets_the_games_name_once() {
        let f = Fixture::new("gs-names");
        let first = f.tried(&[press("jump", &["J"], 0)]).changes;
        assert_eq!(first, [keys("jump", &["K"])]);
        assert_eq!(f.tried(&first).changes, first);
        // A second key next to it: only the new one gets a name.
        assert_eq!(f.tried(&[press("jump", &["K", "K"], 1)]).changes, [keys("jump", &["K", "L"])]);
    }

    #[test]
    fn reset_to_default_is_the_actions_it_changes() {
        let f = Fixture::new("gs-reset");
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("jump=Space", "jump=E")).unwrap();
        assert_eq!(f.tried(&[keys("run", &["R"]), defaults()]).changes, [keys("jump", &["Space"])]);
        f.save(&[defaults()]).unwrap();
        assert_eq!(f.text(), FILE);
    }

    #[test]
    fn a_key_set_after_reset_to_default_counts_once() {
        let f = Fixture::new("gs-reset-key");
        std::fs::write(f.dir.join("hopper.ini"), FILE.replace("jump=Space", "jump=E")).unwrap();
        assert_eq!(f.tried(&[defaults(), keys("jump", &["Q"])]).changes, [keys("jump", &["Q"])]);
    }

    #[test]
    fn a_shader_is_saved_for_a_game_without_settings() {
        let f = Fixture::new("gs-look");
        std::fs::remove_file(f.dir.join("recomplauncher.json")).unwrap();
        f.save(&[look("sharp"), Change::Amount { amount: 80 }]).unwrap();
        assert_eq!((f.game().look, f.game().look_amount), ("sharp".into(), LookAmount(80)));
    }

    #[test]
    fn an_unknown_shader_is_refused() {
        let f = Fixture::new("gs-no-look");
        assert_eq!(f.save(&[choice("fps", 2), look("nope")]).unwrap_err(), "That shader isn't one the launcher has.");
        assert_eq!(f.text(), FILE);
    }

    #[test]
    fn match_my_screen_is_remembered_until_another_choice() {
        let screen = r#"{ "format": 1, "config": [{ "id": "main", "format": "ini", "file": [{ "path": "{install}/hopper.ini" }] }],
      "settings": [{ "id": "size", "label": "Resolution", "choices": [{ "label": "720p", "set": { "size": "720" } }, { "label": "Match My Screen", "set": { "size": "1080" } }] }] }"#;
        let mut p: Profile = serde_json::from_str(screen).unwrap();
        p.settings[0].screen = Some("1920x1080".into());
        let f = Fixture::new("gs-screen");
        let game = Game { g: f.game(), p: Some(p) };
        let matched = game.with(&[choice("size", 1)]).unwrap();
        assert_eq!(matched.g.screen_fit, ["size"]);
        assert!(matched.with(&[choice("size", 0)]).unwrap().g.screen_fit.is_empty());
    }

    #[test]
    fn the_pages_changes_are_read_as_it_sends_them() {
        let sent = json!([
            { "kind": "choice", "setting": "fps", "choice": 2 }, { "kind": "slider", "setting": "volume", "value": 1 },
            { "kind": "keys", "setting": "keys", "action": "jump", "keys": ["W"], "pressed": 0 }, { "kind": "defaults", "setting": "keys" },
            { "kind": "look", "look": "" }, { "kind": "amount", "amount": 80 }]);
        let read: Vec<Change> = serde_json::from_value(sent).unwrap();
        assert_eq!(read, [choice("fps", 2), slider("volume", 1.0), press("jump", &["W"], 0), defaults(), look(""), Change::Amount { amount: 80 }]);
    }
}
