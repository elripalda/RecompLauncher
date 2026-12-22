# iPhone installer

The program behind Settings > iPhone and iPad. It puts RecompLauncher on an iPhone or iPad over the
cable, signed with the player's own Apple Account, and leaves the certificate it was signed with in
the app so games are ready the first time it opens. It also sends the player's own copies of games
into the games on that iPhone (`src/games.rs`), over the cable or the same Wi-Fi.

It's apart from the launcher on purpose: what it needs to talk to Apple and to an iPhone never goes
into a Windows, Linux or Mac build. The launcher (`src-tauri/src/iphone.rs`) fetches it from its own
release the first time the page is opened, with `RecompLauncher.ipa`, and checks both downloads.

A release that should offer this needs these files:

- `RecompLauncher.ipa`
- `iphone-install-windows-x86_64.exe`
- `iphone-install-macos-aarch64` and `iphone-install-macos-x86_64`
- `iphone-install-linux-x86_64`

To try it without a release, make a test build that carries them (`.github/workflows/mac-test.yml`),
or put the two files a computer needs in `iphone/<launcher version>/` in
the launcher's data folder.

What it says and hears is at the top of `src/main.rs`. By hand:

    echo '{"do":"look"}' | cargo run

## What stays on the computer

The signing key, this computer's place in the Apple Account, and, if the player stays signed in, a
key from Apple that only signs apps. They're in the system's own password store (a folder only the
player can read on a Linux without one). The password is never kept or logged.

## Before the first release with it

- Signing in asks a server for the data that makes a computer look like one Apple knows
  (`anisette`). It's the one the `isideload` crate comes with, run by its author. Ask them, or run
  our own.
- Windows needs Apple's free Apple Devices app for the cable. The page says so.
