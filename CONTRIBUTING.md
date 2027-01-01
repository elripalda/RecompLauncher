# Contributing

Thanks for wanting to help. Bug fixes, translations, docs and new features are all welcome.

If you're planning something big, open an issue or ask in the [Discord](https://discord.gg/FUzqGM2cvf) first so we can agree on it before you put the time in.

## Getting set up

You need Rust 1.90 or newer, Node.js 20 or newer and CMake. The full list for each system, including the Windows and Linux extras, is in [docs/BUILDING.md](docs/BUILDING.md).

```
npm ci
npm run dev        # run the launcher
npm test           # the Rust tests
node --test tests/*.test.cjs   # the UI tests
```

## Review rules

Every pull request is reviewed against these rules, the ones an AI agent writes too. If you use an agent, have it read this part before it starts, not after. A pull request that breaks one is sent back or closed.

1. **Fix the cause, not the symptom.** A workaround hides the bug, and it comes back on the next path nobody patched. Don't clear a cache on one event when it should be keyed to what it caches, and don't add a counter or a delay to paper over a race. Find out why it happens and fix that.

2. **Put the logic in one place.** Two copies of a decision drift apart, and then players see two answers. Write one function that every caller goes through. The core (`src-tauri/`) decides, and the window (`ui/`) shows the core's answer instead of working it out again; Launcher Support and the Easy Setup tag work this way since #667. The desktop and Big Picture behave the same. Before you write something new, search for what already does it and use or extend that. This goes for windows, rows, buttons and sentences too, not only for decisions: the desktop and Big Picture share them. Found the same thing built twice? Say so in the pull request, or join them when it's small.

3. **No special cases for one game or one recomp.** The launcher runs every recomp the same way, and a table of game ids only grows and breaks quietly. No hard-coded lists of game ids or recomp names in the launcher, and no new per-game data in the catalog or on the website. Since "one road" (#666, #667), a game's setup comes only from the project's own `recomplauncher.json` in its release, and the project declares what it needs there ([docs/DEVELOPERS.md](docs/DEVELOPERS.md)). If many recomps need something the file can't say yet, open an issue first, so the standard changes for everyone.

4. **Fixes for one recomp go in that recomp.** The recomp rises to the standard; the launcher doesn't bend for one of them. A wrong folder layout in its release, a broken AppImage entry point or an odd file name is fixed in the recomp's own project, or by asking its developer ([docs/ADD-SUPPORT.md](docs/ADD-SUPPORT.md) is how to bring a recomp up to the standard). The same goes for a recomp that breaks a rule: one that updates itself while `RECOMPLAUNCHER=1` is set breaks [the update rule](docs/DEVELOPERS.md#releases-that-install-cleanly), so the fix is in that recomp, not a launcher button to skip its versions (#414 and #673 were closed for this).

5. **No installers: portable files only.** A recomp ships a zip of portable files. If it needs to build something from the player's copy, it ships one program that does that and then runs the game (like Longshot or LostOdyssey), declared as `prepare` in its `recomplauncher.json` ([docs/DEVELOPERS.md](docs/DEVELOPERS.md#prepare-your-own-setup-step)). The launcher never runs a `.exe` or `.msi` setup, and a pull request that adds or extends installer handling won't be taken (#864 removed it).

6. **No code that goes stale.** A guard for something that runs once stays forever, and later nobody knows if it can go. Don't add fixes or guards for a one-time migration or a temporary path that's about to stop running. The exceptions are a bug that stays for good, and protecting data that can't be got back, like saves (#836 and #837 were closed for this).

7. **Weigh whether it's worth adding.** Every feature stays, and someone has to keep it working. Say in the pull request how often the case really happens, whether the need lasts or is one-time, and how easily the code could break. A permanent addition for a rare or one-time need won't be taken, even when it works. If you're not sure, ask in an issue first.

8. **Cover every path to the same bug.** A fix on one path leaves the bug on the others. Think through install, update, version switch, move, reinstall, uninstall, a second PC, an unplugged drive, offline, first launch, settings saved by an older version, and Windows, Linux, macOS and Proton. Say in the pull request which ones you checked.

9. **Store values the way the rest of the code stores them.** A value stored in another form breaks every reader that expects the usual one. If the paths next to it are relative, a new path is relative too, and the same for absolute. This matters most in migrations, which rewrite data players already have.

10. **Tests run the code.** A test that searches the source for a string still passes when the code is broken. Write Rust unit tests next to the code, or UI tests that load the real file in Node's `vm` and call it, like the ones in `tests/` that use `tests/steps-context.cjs`.

11. **No administrator rights.** A recomp is unzip and play ([Recomp Standards](docs/DEVELOPERS.md#on-the-players-pc)). It never needs them, and the launcher never asks for them.

12. **Every text players see can be translated.** The launcher ships in many languages, and a text that skips this shows English to everyone. Use a fixed English key with `{placeholder}` for anything that changes, through `tf()` (`ui/i18n.js`), like `tf('Show All {n}', { n })`; never glue pieces of a sentence together. Add it to every file in `ui/i18n/` and run `python3 tools/launcher-i18n.py --check`.

13. **When `recomplauncher.json` changes, everything that describes it changes too.** Developers write the file from the docs, and the website's SDK guide follows the schema. See [Changing what developers can write](#changing-what-developers-can-write). No new automatic downloads: see [Things the launcher won't do](#things-the-launcher-wont-do) and the closed list of shared types in [docs/SETUP-INPUTS.md](docs/SETUP-INPUTS.md). Keys are asked for only when the file declares them, [never guessed from an NSP or XCI](docs/SETUP-INPUTS.md#conditional-keys-never-inferred-from-nspxci).

14. **A big UI change comes with screenshots.** Reviewers can't judge a screen they can't see. What counts as big, and which screens to show, is under [Pull requests](#pull-requests).

15. **Before you open a pull request:** look for an open pull request that already does it, rebase on the newest `main`, link each issue it fully fixes with "Fixes #123", and say plainly what you didn't build or test.

## Pull requests

- Branch off `main` and keep each pull request to one change.
- Run both test commands before you push. Every pull request also builds and tests on Windows, Linux and Mac, and those checks have to pass.
- Say what you changed and why.
- A big change to what players see, like a new or redesigned screen, window, row, button or layout, needs screenshots or a short clip on the pull request: each new or changed screen on the desktop and in Big Picture, and in the light theme where it changes too. Small tweaks like a word, a colour or a spacing fix don't. A big UI change isn't reviewed until the screenshots are there. The maintainers' own pull requests can skip this.
- Don't bump the version or add patch notes. Releases and version numbers are handled separately.
- Merges into `main` need a review from the maintainer.

## How the code is written

- Follow what's already there before you add something new.
- Comments explain why, in plain words, not what the code already says.
- Keep it simple and readable. Early returns over nested conditions, and an extra named variable over a line that runs off the screen.
- Tests should be simple and explicit, one thing per test.
- Headings, buttons and labels in the launcher use Title Case. Corners, icons and the rest of the look follow [docs/design/brand-rules.md](docs/design/brand-rules.md).

## Changing what developers can write

If your change adds or changes something a developer can put in `recomplauncher.json`, update [docs/recomplauncher.schema.json](docs/recomplauncher.schema.json) and the matching guide ([docs/DEVELOPERS.md](docs/DEVELOPERS.md) or [docs/SETUP-INPUTS.md](docs/SETUP-INPUTS.md)) in the same pull request, with a small example. `cargo test` fails when the schema and the code don't match. Also say in the pull request, in a sentence or two, what the SDK guide on recomplauncher.com should add or change, so it goes in the patch notes at release.

## Things the launcher won't do

RecompLauncher never downloads game files, BIOS files, firmware or keys. Pull requests that add that won't be merged. Players always bring their own copy of the game.

No installers: portable files only. The launcher never runs an `.msi` or a setup program a release comes with, and pull requests that add that won't be merged. A game built on the player's PC declares its build as `prepare` ([docs/DEVELOPERS.md](docs/DEVELOPERS.md#releases-that-install-cleanly)).

## Security issues

Please don't open a public issue for a security problem. See [SECURITY.md](SECURITY.md).

## License

By contributing, you agree your work is released under the [GPL v3](LICENSE), like the rest of the launcher. The one exception is [`docs/android/RecompSaveDoor.java`](docs/android/RecompSaveDoor.java), the save door developers copy into their games: it is MIT licensed (the notice is at the top of the file), and changes to it are released under MIT too.
