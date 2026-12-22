# Games inside the iPhone app

iOS doesn't let one app install another. So on an iPhone the launcher keeps the games inside itself:
Get puts a game in the launcher's own folder, signs it with the player's own certificate, and Play
opens it from there. This folder is the part that does it. It's built on
[LiveContainer](https://github.com/LiveContainer/LiveContainer) (AGPL 3.0, see `LICENSE`).

## How a game gets here and runs

1. **Set up, once.** iOS only opens code signed with the player's own Apple ID. AltStore or SideStore
   signed the launcher with a certificate, and hands it over when asked
   (`recomplauncher://certificate?...`). It stays in the iPhone's keychain. A computer that installs
   the launcher can leave the same link in the app's Documents, as `certificate.link`: it's read as
   the launcher opens, once, and taken away.
   `status` says until when iOS opens the launcher (`opens`, 7 days with a free Apple ID), so it can
   ask for a refresh in time.
2. **Get.** The launcher downloads the game's `.ipa` and unpacks it (`src/ios_games.rs`). `RLGames.m`
   changes its program into something another app can load, signs all of it, and moves it to
   `Documents/Applications/<game>.app`. Its saves go in `Documents/Data/Application/<game>`.
3. **Play.** One iPhone app is one program at a time. The launcher notes which game was picked, leaves
   a one-time mark (`Library/rl-play`) and asks iOS to open it again. `main.mm` runs before anything
   else: with a game picked and the mark there it takes the mark away and starts the game, otherwise
   the launcher. The game sees its own saves folder as its home folder.
4. **Back.** `RLGuest.m` runs inside the game. It keeps the time played, and shows a button to the
   launcher when the player leaves the game and opens it again. Without a game picked the next start
   is always the launcher, also after a crash.
5. **The menu.** With a controller, holding View (Create on PlayStation) opens a menu over the game:
   Resume, Take a Screenshot, Quit Game. View + RB (Create + R1) takes a screenshot at once. Both as on
   a computer (`src/pads.rs`). `RLPads.m` looks at the buttons beside the game and hides them from it
   while the menu is up, and the game is told what iOS tells it when Control Center covers it, so most
   games pause. Screenshots go to the player's photos. Quit Game tells the game it's leaving the
   screen, so it saves, and opens the launcher.

An app built without this part still works: it hands each game to AltStore or SideStore, which puts
it on the Home Screen.

## What's here

| File | What it does |
| --- | --- |
| `version.sh` | Which LiveContainer it's built from. Moving to a newer one means going over `lc.patch` again. |
| `source.sh` | Gets that source, takes out LiveContainer's own screens, adds `lc.patch` and `overlay/`. |
| `lc.patch` | Our changes to LiveContainer's files. |
| `overlay/` | Our own files: `RLGames.m` (set up, get, play, files), `RLGuest.m`, `RLPads.m` and `RLMenu.m` (inside a game). |
| `main.mm` | The app's start: a game or the launcher. |
| `build.sh` | Builds it with Xcode, for a phone or a simulator. |
| `embed.sh` | Puts what was built into a finished app or `.ipa`. |
| `entitlements.plist` | What the app asks iOS for: the larger share of memory games may have. |

`after-init.sh` (one folder up) puts `main.mm` in the Xcode project Tauri makes.

## Trying it

`tools/ios-games` builds this part with a small stand-in for the launcher and plays test games and
real ones on a simulator (`ios-games.yml`). `tools/ios-sim/play.cjs` does it in the whole app
(`ios-sim.yml`). A simulator doesn't check signatures the way an iPhone does, so a change to signing
has to be tried on a phone.
