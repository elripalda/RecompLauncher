# Adding RecompLauncher support to a recomp

The steps, the rules and the finishing report for adding RecompLauncher support to a recomp's
repository, whoever does it. Read all of it before changing anything. Everything else is in this
`docs` folder, and these files are the only place the rules are kept, so they're always current.

[DEVELOPERS.md](DEVELOPERS.md) is long (over 40,000 characters). Download the raw file and read it
whole, so nothing is cut off:
https://raw.githubusercontent.com/elripalda/RecompLauncher/main/docs/DEVELOPERS.md

## The files

| File | What's in it |
| --- | --- |
| [DEVELOPERS.md](DEVELOPERS.md) | The full guide to `recomplauncher.json`, and the Recomp Standards |
| [SETUP-INPUTS.md](SETUP-INPUTS.md) | Named Easy Setup inputs: several discs, optional DLC, the player's keys |
| [recomplauncher.schema.json](recomplauncher.schema.json) | The JSON schema, also at https://recomplauncher.com/schema/recomplauncher.json |
| [examples/fifawc14.json](examples/fifawc14.json) | An Xbox 360 recomp with a settings file |
| [examples/streetball.json](examples/streetball.json) | A PS2 recomp with settings passed on the command line |
| [examples/multidisc-inputs.json](examples/multidisc-inputs.json) | Several files from the player |
| [examples/achievements.json](examples/achievements.json) | Achievements and leaderboards |
| [FLATPAK.md](FLATPAK.md) | Your recomp in the RecompLauncher Flatpak |
| [ANDROID.md](ANDROID.md) | Android builds: the APK, signing, releases and testing |

For raw copies, put the file name after
`https://raw.githubusercontent.com/elripalda/RecompLauncher/main/docs/`.

## What to do

1. **Learn the project.** How it finds the game's files, what it needs from the player's copy (a
   disc image, a ROM, extracted files), how it starts, where it keeps settings, saves and logs, and
   how releases are built. In DEVELOPERS.md: "Releases that install cleanly", "Where your game
   writes" and "Not allowed".
2. **Check the file it already has, if any.** When the project already has a
   `recomplauncher.json`, in its repo or its newest release, check it before you change anything:
   - it passes the schema;
   - every path in it matches the files in the newest release: the program, settings files, saves,
     logs and `prepare.done`;
   - every flag it passes really exists in the code;
   - it's in every release download (step 4);
   - it can start every system the project ships a build for, and its `repo` is right (step 3).

   Then fix what's broken and add what's missing. Keep the developer's file and their values,
   change only what needs changing, and don't rewrite it. If it's complete and correct, say so, and
   go on from step 5.
3. **Write `recomplauncher.json`** with every part that fits. Start it with
   `"$schema": "https://recomplauncher.com/schema/recomplauncher.json"`.
   - Easy Setup (`start`, and `inputs` with the player's copy: one input of role `game`, or one of
     role `disc` for each disc): the player picks their copy, the launcher checks it, sets it up and starts the game. In DEVELOPERS.md:
     "Launch: plays from RecompLauncher". If it needs more than one file from the player:
     SETUP-INPUTS.md. A profile can ask for several files or folders (up to 32), one input each.
   - **A recomp for either Switch console accepts `.nup` first; for a Switch NSP or XCI, it asks
     for keys.** `.nup` is the preferred format on both Switch consoles, for three reasons: one
     file can hold the base game with its update and DLC, so Easy Setup shows those rows as
     included and asks for nothing more (SETUP-INPUTS.md: "An update or DLC in the player's .nup");
     it's unencrypted, so no prod.keys or title.keys are needed; and a player makes one from what
     they already have, an extracted exefs/romfs folder or a Switch XCI/NSP with their own keys
     (DEVELOPERS.md: "Accept the formats people actually have" names the tools). Accept a Switch
     XCI/NSP too where the project can read it, with the player's keys, and list `xcz` and `nsz`
     (the same files compressed) only when it can read those as well. List `nup` first in the
     game input and in its label:
     `"Your game (.nup, or .xci/.nsp with keys)"`.
     prod.keys and title.keys are two inputs of `"role": "key"` with
     `"formats": [{"type": "file", "extensions": ["keys"]}]`, named in `requires` on the XCI/NSP
     format only, so a .nup never asks for them. The player picks them per game. Don't write
     `"shared": "switch.prod-keys"` / `"switch.title-keys"`: the schema no longer accepts it.
     Launchers still read it in files that are out already; change it in the next release. In
     SETUP-INPUTS.md: "Keys, only for XCI/NSP".
   - **Play goes straight into the game.** Have the support skip the project's own launcher window,
     and set `opens` in `start` (or on each entry of `games`) to what a player sees after pressing
     Play: `"game"` (also a window that only shows progress and starts the game by itself) or `"launcher"`. In DEVELOPERS.md: "`opens`: what Play opens".
   - Settings in the launcher (`config` and `settings`): the project's settings file or
     command-line options, shown in the launcher. In DEVELOPERS.md: "Settings: in the launcher".
   - Setup step and verification (`prepare`, and `dumps` on the copy's input): a windowless setup step with
     progress lines, and the known good copies of the game. In DEVELOPERS.md: "Preparation and
     verification", and "Vendor SDKs the build needs" for DLSS and the like.
   - **The setup step runs again after every new release.** When the game is already set up, it
     must finish without asking for the player's copy again: when the build is current, print
     `progress 1 Already built` and exit with 0. To build again without the copy, use
     `keeps_copy`, and write the copy as one argument (`--game={input:game}`, not
     `"--game", "{input:game}"`). A step that was cancelled must not
     leave it stuck: the launcher ends its whole process tree, so a `finally` or a lock folder
     never gets cleaned up. Clean up a leftover run when the step starts. In DEVELOPERS.md:
     "Preparation and verification".
   - **A program for every system.** `start.program` (and `prepare.program`) lists programs to try
     in order. When the project ships a Linux or Mac build, list that build's program too, not
     only the `.exe`. With only a Windows program, the Linux or Mac download can't start, and
     recomplauncher.com doesn't show the file before the download. For an AppImage, see
     "AppImages" in DEVELOPERS.md.
   - **A Linux build is a Linux program.** Don't make a Linux download that runs the Windows
     program through Proton or Wine. Without a native Linux build, the project adds no Linux
     download: the Windows zip covers Linux, and its setup step has to work through Proton. In
     DEVELOPERS.md: "Releases that install cleanly".
   - **A mods folder gets a button.** When the project keeps mods in a folder of its own
     (`folders.mods`), add an `actions` button that opens it:
     `{"id": "mods", "label": "Open Mods Folder", "open": "mods"}`. Without it, players don't know
     where mods go. In DEVELOPERS.md: "`folders`, `actions` and `exit_codes`".
   - **Its mod stores: `mods`.** When the game has a community on Thunderstore or a page on
     GameBanana, and reads mods one of the ways DEVELOPERS.md lists, name them in `mods`. That gives
     its page a Mods tab. In DEVELOPERS.md: "`mods`".
   - **Several games, or one game for several consoles: `games`.** A release that plays more
     than one game lists each in `games`, with the `args` that start it straight into that game,
     and each game's own `console`: the pack's consoles are worked out from them.
     Tell the developer to make artwork for the pack itself and add it in the developer hub on
     recomplauncher.com: a cover (600×900), a backdrop (1920×620 or bigger), a logo (PNG with a
     see-through background), an icon (512×512) and a grid, the wide picture (920×430). Its games
     need none: each gets its art from the game it's paired with. Without its own art, the pack
     shows a collage of its games' covers. In DEVELOPERS.md: "Make artwork for the pack itself".
     When it's the same game from different consoles' copies, it's one game in editions: every
     entry gets a `console`, and the others name the first one in `edition_of`. Keep the ids
     recomplauncher.com already shows for the release's games: installs, saves and play time
     follow them, so a new id is a new game to every player. In DEVELOPERS.md: "`games`: several
     games, or one game for several consoles".
   - **System requirements, only as the project states them.** When the README or the release
     notes give hardware requirements, copy them as written into `system.minimum` and
     `system.recommended` (`os`, `cpu`, `gpu`, `ram`, `storage`) and `system.notes`. When they give
     none, leave these out. Never guess, look anything up or fill in a value they don't give. For
     a README that says "8 GB (16 GB recommended)" for memory:
     `"minimum": { "ram": "8 GB" }, "recommended": { "ram": "16 GB" }`. In DEVELOPERS.md:
     "System requirements: a minimum and a recommended PC".
   - **`repo` is this project's** (`owner/name`), or leave it out. A file copied from another
     project still names that one: change it, or the file is taken for the other project's.
   - The three examples above are complete files to copy from.
4. **Ship it in every release.** Put `recomplauncher.json` at the top of each release zip, next to
   the executable, and inside the AppImage at `/recomplauncher.json` if there is one. A plain `.exe`
   can't carry the file: change that release to a zip with both. Update the
   release workflow or packaging script so it's always included. Players only get the file in a
   release: one that's only in the repo does nothing for them. In DEVELOPERS.md: "Where the file
   goes".
   - **The file is only in the release?** Some projects pack their releases by hand, with no
     release workflow or packaging script in the repo, and keep `recomplauncher.json` only inside
     the release archive. Start from that file and make your changes. Add it at the repo root in
     the pull request, and ask the developer in the description to put it at the top of the next
     release archive.
   - **Turn off every self-update.** Before you open a pull request, find each way the game or its
     setup step can update or replace itself: a check at start-up, a "check for updates" button,
     any download-and-replace, repair or self-patch path. Search the code, not only the menus.
     Each must be off when `RECOMPLAUNCHER=1` is set: the launcher installs and updates the game,
     so a self-update replaces files under it and breaks its version tracking. A line like
     "RecompLauncher keeps this up to date" in place of the update button is the usual way. Check
     Windows and Linux both: `APPIMAGE` isn't set under the launcher, so an AppImage-only updater
     may already be off on Linux, but the Windows one usually isn't. In DEVELOPERS.md: "Where your
     game writes".
5. **Check the project against the Recomp Standards** (the "Recomp Standards" section of
   DEVELOPERS.md). Fix the ones that are small and safe, most of all accepting the standard file
   formats for its console (CHD for disc-based consoles, decrypted dumps for PS3, PS4, PS5 and
   Vita, `.nup` first on both Switch consoles, with a `--prod-keys <path>` option only for a Switch
   XCI/NSP, and so on). Leave the bigger ones for the report.
6. **Add the "Get it on RecompLauncher" badge** near the top of the README, linking to the recomp's
   page. If it's listed on RecompLauncher, its page is `https://recomplauncher.com/game/RECOMP_ID`:
   find its `id` in https://recomplauncher.com/pc-catalog-web.json by matching its `repo`
   (owner/name). If it isn't listed yet, link to https://recomplauncher.com. Use this exactly, so
   it follows GitHub's light and dark themes:

   ```html
   <a href="https://recomplauncher.com/game/RECOMP_ID"><picture><source media="(prefers-color-scheme: dark)" srcset="https://recomplauncher.com/assets/press/launcher/badge-light.svg"><img alt="Get it on RecompLauncher" src="https://recomplauncher.com/assets/press/launcher/badge-dark.svg" height="48"></picture></a>
   ```

7. **Check your work.** Validate `recomplauncher.json` against the schema with a JSON schema tool.
   Build the project if you can, and start it once without the new arguments to make sure nothing
   changed for players who don't use the launcher. In DEVELOPERS.md: "Checking your file".
   - **Say plainly what you didn't build or test**, in the pull request and the report. Don't
     say it works on Linux, through Proton or on the Steam Deck unless you tried it there: say
     it's untested.
8. **Trace every Linux path** before you open a pull request. For each path in
   `recomplauncher.json` (`saves`, `config` files, `folders` such as logs, and `prepare.done`), find
   where the game really writes on Linux when the launcher starts it: unpacked, with `APPIMAGE`
   unset and `APPDIR` set to `{install}`. None may land under `{install}/usr/`, or on any other file
   or folder the release ships: every update replaces those. In DEVELOPERS.md: "Where your game
   writes".
   - **Moving the game's data to `{data}`?** List only the new place. Don't keep the old one
     anywhere in `recomplauncher.json` (`saves`, `folders`, `config`, logs, or an `if` that looks
     for an old copy), inside `{install}` or outside it, and don't add code that copies the old
     files over on first start. Change the `saves` entries in place, one new place per old entry
     in the same order: the launcher's save backups and cloud saves carry the saves across, and a restore lands in the new place. Add a line to the
     project's changelog telling existing players. In DEVELOPERS.md: "Moving to `{data}`".
9. **Finish with the report** below, for the developer.

## Rules

- **Skip the project** when it's archived or private, when an earlier RecompLauncher pull request
  to it was closed without merging, or when its README or CONTRIBUTING says it doesn't want outside
  or automated pull requests.
- **Never add game files**: no ROMs, disc images, extracted assets or keys.
- **None of the workarounds in [Not allowed](DEVELOPERS.md#not-allowed)**: installers, writing
  outside `{install}` and `{data}`, old data places kept listed, administrator rights, a
  self-update or a game download under the launcher, a shared BIOS or firmware type, per-game data
  on the website, and steps for one system only. Each one there has the way to do it instead.
- **Fix the recomp, not the launcher.** If the release doesn't fit the guide (wrong folder layout, a
  broken AppImage entry point, odd file names), change the recomp's own release or packaging so it
  does. RecompLauncher doesn't add special code for one recomp.
- **Code changes are opt-in.** Small source changes are welcome where Easy Setup or the setup step
  needs them (a `--game <path>` option, a windowless `--prepare` mode that prints
  `progress 0.4 Text` lines) or to accept more file formats. Without the new arguments, the game
  must start and behave exactly as before.
- **No installers: portable files only.** If the release is an installer (`.msi` or a setup
  `.exe`), change it to a zip of the folder; a build on the player's PC is its `prepare` step.
- **Reuse what's there.** Don't rewrite the project's file checks or settings code.
- **Keep the project's style**, keep the diff small, and use separate commits: the code changes,
  `recomplauncher.json`, the packaging changes and the badge.
- **Don't change gameplay, graphics, saves or config formats.**
- **Never invent values.** For an input's `dumps`, only use sizes and CRC32s you can verify from
  [Redump](http://redump.org), [No-Intro](https://no-intro.org) or the project's own docs. If you
  can't verify one, leave it out and say so in the report.
- **`retroachievements` only when it's already true.** Set it only when the game already signs in
  to RetroAchievements through the Recomp Achievements library. Don't add RetroAchievements to a
  project yourself.
- **`achievements_of` only when both projects agreed on it,** and the game already sends the other
  recomp's event names and leaderboard numbers.
- **`achievements` and `leaderboards` only when the game already sends them.** Write them only when
  its code already reports to the Recomp Achievements library, with the numbers and event names
  from that code or from its list on the website. Never make up an achievement or a leaderboard, and
  never change a number: players' unlocks and results are stored by it. If you can't find the
  numbers, leave the lists out and say so in the report.
- **If you open a pull request**, give it a short, friendly description: what it adds for players,
  then the code changes listed separately, noting they only apply when the launcher passes the new
  arguments. When the project already had a `recomplauncher.json`, say in plain words what was
  wrong or missing in it. Large code changes can go in a second pull request.

## The report

End with a message to the developer, in this shape:

> **What I added**: the parts in `recomplauncher.json`, the code changes, the packaging changes and
> the badge, in a few lines.
>
> **What I checked, and how**: the schema check, the build, the start without new arguments, each
> self-update and how it's turned off, and where the `dumps` values came from. Then what you
> couldn't build or test.
>
> **Things that would make your recomp better**: one line each for every Recomp Standard the
> project doesn't meet yet and wasn't changed: what it is, why players care, and roughly how big a
> change it is (small, medium, large). Include Recomp Achievements if the project doesn't have
> it: achievements, Beaten and Mastered games, and leaderboards for its players
> (https://github.com/elripalda/RecompAchievements).
>
> **Anything I wasn't sure about.**
>
> **Make it yours on RecompLauncher**: a free developer account at https://recomplauncher.com/dev
> (sign in with GitHub, which finds your repos) lets you claim the recomp. Its page then shows it
> as yours, with the Verified developer badge once approved, and you can edit its page and art,
> see its stats, read player reports with their logs, and your new releases reach players faster.
