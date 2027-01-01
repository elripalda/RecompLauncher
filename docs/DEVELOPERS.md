# Works with RecompLauncher

Adding support to a recomp? [ADD-SUPPORT.md](ADD-SUPPORT.md) has the steps, the rules and the
report to finish with. [Not allowed](#not-allowed) lists the workarounds that get a release sent
back.

This guide is the standard. When your release doesn't fit it (its folder layout, an AppImage entry
point, file names), the fix goes in your recomp, not in the launcher: RecompLauncher doesn't add
special code for one recomp. If the guide is missing something many recomps need, open an issue.

For multiple discs, DLC slots and keys asked for only by the formats that need them, see
[Named Easy Setup inputs](SETUP-INPUTS.md). That extension is limited to game inputs, keys picked
per game and two shared types (the Wii U common key and NVIDIA DLSS). BIOS/firmware management and multidisc hashing are explicitly deferred.

RecompLauncher can set your recomp up for the player. They drop in their disc image, watch it get
checked and set up, change your video settings on the game's page, and press Play. They never
open a config file or your own launcher.

All of it comes from one file you write, `recomplauncher.json`. [Any launcher can use
it](#any-launcher-can-use-this-file), not only this one. Your recomp doesn't have to change: the
launcher only does what a player would do by hand. It edits your settings file, passes
command-line arguments and starts your executable.

It has four parts. Add the ones your game needs: a game that reads the player's disc while it
runs is completely set up without a `prepare` step.

| Part | What players get | What you add |
| --- | --- | --- |
| Launch | Drop in a disc, it's checked and set up, Play starts the game directly | `inputs` and `start` |
| Settings | Your video and gameplay settings on the game's page and in Big Picture mode | `config` and `settings` |
| Preparation | Your own setup step that runs once before Play | `prepare` |
| Verification | A "verified" badge when the player's copy matches a known good dump, and another game's copy refused | `dumps` for the badge; `check.ids`, `check.nup_build_id`, `check.n64_id` or `check.mac_bundle_ids` on the `game` input for the right copy ([IDs for each console](#ids-for-each-console)) |

The rule: use `start` to pass inputs the game reads when it starts. Add `prepare` only when your
game has separate work to do before Play, like importing assets or recompiling from the player's
dump. Verification works with either.

Game pages have a Launcher Support box with four rows: Easy Setup (`start` and the player's copy),
Straight to Game ([`"opens": "game"`](#opens-what-play-opens)), Game Settings (`settings`) and Cloud
Saves (`saves`). When all four come from your own file, the box says Full Support.

Each row is marked as coming from your own `recomplauncher.json`, from RecompLauncher, or not there
yet. Only the file in your release counts
(see [Where the file goes](#where-the-file-goes)): one that is only in your repo doesn't reach
players, on any host. Only what the launcher can use counts: a file that
doesn't fit the format is skipped whole (the box says the launcher can't read it), and Easy Setup
needs `start` and the player's copy: `game`, or a required input of role `game` or `disc` that
isn't a shared type, never one without `start` (the cases are in
[easy-setup-cases.json](easy-setup-cases.json), which the launcher tests against). A free
[developer account](https://recomplauncher.com/developers?signup=1) puts the verified tick next to
your name there.

Launch takes about ten minutes. Before any of them, your releases need to install cleanly, which
most already do: see [Releases that install cleanly](#releases-that-install-cleanly).

## Any launcher can use this file

`recomplauncher.json` has our name because it started here, but it isn't only for us. The format
is open: any launcher or tool may read the file in your release and set up your game with it.
Nobody has to ask us.

It already works that way. [Quiver](https://github.com/QuiverLauncher/quiver-launcher), another
launcher, reads the same file and uses it for its own Easy Setup, with our full support. You add
the file once, and players of both launchers get the setup.

The file doesn't tie your recomp to RecompLauncher either. It sits next to your program, and your
recomp still runs without any launcher.

Once the format has settled, we plan to give it a neutral name and move its documentation to a
repo that we share with other launchers, so that it belongs to the whole community.

## Releases that install cleanly

The launcher installs and updates your recomp straight from your GitHub releases. Nothing goes
through us, and every release you publish reaches players the next time the launcher checks.

- **One file per system.** Put the system and the processor in the name:
  `MyRecomp-v1.2.0-Windows-x64.zip`, `MyRecomp-v1.2.0-Linux-x64.AppImage`. The launcher picks the
  file for the player's PC from those words. Builds for ARM say `arm64`.
  Players never see a list of your release's files. When a system has several (one per region,
  say), the launcher installs the one your listing names, or its best guess when it names none, so
  put them in one build or list them as separate recomps. Only on Linux with Proton on, a release
  with a Linux build and a Windows one lets the player choose between those two.
  Android builds are an `.apk` in the same release or one of its own: see [ANDROID.md](ANDROID.md).
- **A Linux download is a real Linux build.** The game itself is a Linux program. A package that
  starts the Windows program through Proton or Wine isn't one, even when its setup runs natively on
  Linux or it brings its own Wine, and the store doesn't list it as a Linux build. Without a Linux
  build, add no Linux download: on Linux and the Steam Deck, with Proton on, the launcher offers
  your Windows zip and runs it through Proton. Its [`prepare`](#prepare-your-own-setup-step) step
  runs through the same Proton, so make sure it works there.
- **Portable files, never an installer.** RecompLauncher doesn't run installers: not an `.msi`,
  not a setup `.exe`. A release that's only an installer doesn't play by itself: players have to
  run it on their own and pick the program it installed. On Windows, ship a `.zip` (or `.7z`) of
  your folder. If the game has to be built from the player's copy, the program you ship builds it
  and then runs it, and what players start never changes ([Ship one program](#releases), like
  [LostOdysseyRecomp](https://github.com/freefrank/LostOdysseyRecomp/blob/main/recomplauncher.json)).
  Declare that build as [`prepare`](#prepare-your-own-setup-step), and Easy Setup runs it.
- **Everything is in the release file.** The file players download holds the whole game and what
  its setup step needs, apart from what the player brings, like their copy of the game, updates, DLC
  or keys. Don't ship only a small launcher that downloads the game after that: the launcher checks
  and updates the file in your release, and can't do that for files your program fetches itself. Only
  files you may not ship yourself, like NVIDIA's DLSS files, can be downloaded when they're needed: see
  [Vendor SDKs the build needs](#vendor-sdks-the-build-needs). A big optional extra that doesn't fit
  in the release (GitHub allows less than 2 GB per file), like an HD texture pack, can be a tick in
  the setup step too. The game must be complete without it: see
  [Big optional extras](#big-optional-extras).
- **On Linux, one AppImage.** Build it portably, so it runs on older systems too: in a GitHub
  Actions `ubuntu:22.04` container, or the Steam Runtime's `sniper` SDK. The launcher unpacks it and
  plays the game from a plain folder (see [AppImages](#appimages)), so it has to run from wherever
  it's unpacked: see [Your AppImage has to run unpacked](#your-appimage-has-to-run-unpacked).
  A tarball (`.tar.gz`, `.tar.xz` or `.tar.zst`) is only a backup, for when there's no AppImage or
  it won't unpack. If you ship one, put `recomplauncher.json` at its top too, and list its program
  after the AppImage in `start.program` and `prepare.program`:
  `["MyRecomp-x86_64.AppImage", "MyRecomp"]`.
- **One folder on top is fine.** A zip with everything inside `MyRecomp-v1.2.0/` is unwrapped, so
  your program lands in the game's folder either way.
- **A Linux build packed twice is fine too.** A zip whose program is in one `.tar.gz` inside it, as
  GitHub Actions uploads often are, is unpacked all the way (RecompLauncher 0.95 Beta 3 and later).
  On a Mac, so is a zip with one `.dmg` and a readme in it (after 0.95 Beta 3).
- **Keep extras out of the way.** Files with `debug`, `symbols`, `pdb` or `source` in the name, and
  `.sha256`, `.sig` and `.asc` files, are never taken for the game. So a source archive you upload
  yourself says `source` in its name: `MyRecomp-v1.2.0-source.tar.gz`.
- **Name your tools for what they do.** Without [`start.program`](#start), and with no program in
  the release named like your game, players are asked once which program starts it. A tool or
  server you release beside the game says so in its file name (`MyRecomp-v1.2.0-server-Linux-x64.zip`,
  `MyRecomp-v1.2.0-shader-translator-Windows-x64.zip`), so it's never taken for the game's build.
  The launcher knows a tool by words like these in a file's or a program's name: `server`,
  `dedicated` or `relay`; `tool` or `tools` (also at the end of a word, like `ModTool`); `patcher`,
  `extractor`, `converter`, `dumper` or `packer`; `shader`, `translator` or `compiler`; `config`,
  `settings` or `options`. In a release file's name, put the word on its own, between `-`, `_` or
  `.` (`MyRecomp-patcher-Linux-x64.zip`, not `MyRecompPatcher-Linux-x64.zip`); only a program's
  name is split at capitals too. And put it in the tool's file only: a word every file of the
  release has counts as your game's name. `launcher` isn't a tool word: many games ship as
  `MyGame-Launcher.exe` or `MyGame-launcher.zip`, so the launcher takes those for the game. Don't
  name a tool only `launcher`; give it one of the tool words.
  Which file the launcher takes from a release, case by case, is in
  [release-file-cases.json](release-file-cases.json), which it tests against.
- **Checked on the way in.** GitHub keeps a SHA-256 of every file you upload, and the launcher
  checks the download against it before installing. You don't have to do anything.
- **Updates keep what the game made.** An update unpacks over the game's folder, so saves,
  settings and caches your game wrote stay. That also means a settings file *inside your release*
  replaces the player's on every update. Ship defaults instead (`default.toml`, or write them on
  first start), or let the launcher write them with `config.new`.
- **Updates go in whole or not at all.** A file your last release had and the new one doesn't
  goes with the update, unless the game changed it. If anything stops an update (a locked file, a
  full drive, the PC turning off), the game is left exactly as it was, and an update cut off by the
  launcher closing is finished or undone the next time it starts. Your release's files are only
  ever all old or all new. A release that has a file where the last one had a folder (or the other
  way round) replaces it only when it holds nothing but your last release's files; when the
  player's own files are there, the update stops and says so, and nothing changes.
- **`recomplauncher.json` at the top of the zip**, next to your program.
- **Pre-releases are betas.** Mark a test build as a pre-release on GitHub. Normal players stay on
  your latest full release, and we can open the pre-release as a beta in the launcher, where
  players join it with one button and go back just as easily. See [Betas](#betas).

## Where your game writes

The launcher moves, backs up and uninstalls a game as its folder. What your game writes inside it
goes along; what it writes anywhere else is left behind. So:

- **Write only under `{install}` and `{data}`.** `{data}` is `recompdata` inside the game's folder,
  the one place for everything your game makes: saves, settings, caches, builds. The launcher
  makes it before your game or your setup step starts, and passes it as `RECOMPLAUNCHER_DATA`.
  Don't ship a `recompdata` folder in your release. A path in your file outside them is an error
  in the Developer tab ([Checking your file](#checking-your-file)), and so is one that climbs out
  with a `..` part, like `{data}/../logs` or `{install}/..`.
- **Take one data path for everything, like portable emulators do.** A command-line option or
  `RECOMPLAUNCHER_DATA` that moves all of it at once, not one option per kind of file. Without one,
  keep your system's usual places. An AppImage or a `.app` writes to the system's usual places
  (`~/.local/share`, `~/Library/Application Support`) unless it's given a data path; given one,
  it's portable and the launcher looks after it. Your program's own files (an unpacked
  AppImage's `AppRun` and `usr/`, a `.app`'s contents) are replaced on every update, so nothing
  your game writes goes there: it goes in `{data}`.
- **Caches go in `{data}`, under `{data}/cache`.** Backups and cloud saves leave `cache` folders
  out, so a shader cache never fills a player's save copies.
- **Temp is temp.** Your setup step gets a temp folder of its own (see [`prepare`](#prepare-your-own-setup-step)),
  emptied after every run. Nothing you need later goes there.
- **Name the program in both.** `start.program` and `prepare.program` say which file runs. Make it
  the one program you ship, with a flag for the setup step (see [Ship one program](#releases)). Don't copy
  yourself somewhere else and run from there (bootstrapping): the launcher updates the copy in the
  game's folder, so the other one goes stale.
- **Don't depend on `$APPIMAGE`.** On Linux the launcher always unpacks your AppImage and runs it
  from a plain folder, so `APPIMAGE` is never set (see [AppImages](#appimages)).
- **Beside your program is `{install}/usr/bin`.** A game that finds its folder from its own
  program's path (`SDL_GetBasePath()`, `/proc/self/exe`, `argv[0]`, or `dirname $APPIMAGE` falling
  back to the program's folder) gets `{install}/usr/bin` under the launcher. An update replaces
  every file your release ships there, and only the files your manifest names (`saves`, `config`)
  are kept by backups, cloud saves and Uninstall. Write to `RECOMPLAUNCHER_DATA` when it's set,
  otherwise to your game's usual per-user place.
  Not to `APPDIR` either: that's `{install}` itself, next to your release's own
  files. What your game makes goes in `{data}` (`RECOMPLAUNCHER_DATA`), the one data path the
  launcher moves, backs up and keeps through updates. The same goes for a portable mode marker
  (`portable.txt` beside the program): when `RECOMPLAUNCHER_DATA` is set, it wins over portable
  mode.

  ```c
  const char *data = SDL_getenv("RECOMPLAUNCHER_DATA");  /* set by the launcher */
  char *dir;
  if (data && *data) dir = SDL_strdup(data);             /* wins over portable.txt */
  else if (portable) dir = portable_dir();               /* your own check and folder */
  else dir = SDL_GetPrefPath("MyStudio", "MyRecomp");    /* the usual per-user place */
  ```
- **Never update yourself when `RECOMPLAUNCHER=1`.** Your game and your setup step both get it,
  and the launcher brings players every release you publish, by itself once they turn on
  automatic updates. If only a flag turns your updater off, put it in `start.args`, like
  `"args": ["--no-update-check"]`.

```json
"start": { "program": ["MyRecomp.exe"], "args": ["--data", "{data}"] },
"prepare": { "program": ["MyRecomp.exe"], "args": ["--prepare", "--game", "{input:game}", "--data", "{data}"], "done": ["{data}/build/game.pak"] },
"saves": ["{data}/saves"]
```

Only `{data}` and the setup step's temp folder reach the Mac version of the launcher; neither has
been tried on a Mac yet.

## Not allowed

These workarounds keep coming up. Each one breaks something for players, so a release or a
`recomplauncher.json` that uses one is sent back. The way to do it instead is next to each.

- **An installer, or a separate setup program the player has to run.** The launcher never runs an
  `.msi` or a setup `.exe`, so the game doesn't play by itself. Ship a zip or a `.7z` (on Linux,
  an AppImage) with one program that builds from the player's copy if it needs to and then runs
  the game, declared as [`prepare`](#prepare-your-own-setup-step), like LostOdysseyRecomp and
  Longshot. See [Releases that install cleanly](#releases-that-install-cleanly) and
  [Ship one program](#releases).
- **Writing outside `{install}` and `{data}`.** No `%APPDATA%`, Documents, `~/.local/share` or
  identity files in the registry: what the game writes elsewhere is left behind when the launcher
  moves, backs up or uninstalls it. Something extra, like an online identity, goes in a folder of
  its own in `{data}` that `saves` lists. See [Where your game writes](#where-your-game-writes).
- **Keeping the old place listed after a move to `{data}`, or copying old files over on first
  start.** Backups and cloud saves carry saves across the move when each old entry keeps its
  position (see [Moving to `{data}`](#moving-to-data)), and an entry or copy code kept only for a
  one-time move goes stale.
- **Needing administrator rights for anything.** A recomp is unzip and play, and the launcher never
  asks for them. See [On the player's PC](#on-the-players-pc).
- **A self-updater, an update check or a game download that runs when `RECOMPLAUNCHER=1`.** The
  launcher installs every release you publish, and a self-update replaces files under it. See
  [Where your game writes](#where-your-game-writes).
- **Asking the launcher for a shared BIOS, firmware or key type.** The shared types are a closed
  list, and the launcher never manages or shares BIOS or firmware. Ask for it with an input your
  project reads ([`"role": "other"`](SETUP-INPUTS.md#a-file-or-folder-only-your-project-needs-role-other)):
  the launcher passes the path unchecked, for this game only. Keep a fallback where you can, so
  it's `"optional": true`.
- **Per-game data on the RecompLauncher website or catalog, or in the launcher.** Everything about
  how your game is set up and started comes from the `recomplauncher.json` in your release. If
  many recomps need something the file can't say yet, open an issue.
- **A step that works on one system only, without saying so.** A `.bat` setup step, say, with no
  Linux program listed while you ship a Linux build. List a program for every system you ship in
  `start.program` and `prepare.program` (`["Setup.cmd", "setup.sh"]`): each system runs the one
  made for it, so one zip can carry them all. When something really works on one system only, say
  so in your README.

## Where the file goes

The launcher uses the first one it finds:

1. **Inside your AppImage.** Put `recomplauncher.json` at the AppDir root before packaging a
   type-2 AppImage. It belongs to that exact build and takes precedence over an adjacent file.
2. **Your release folder.** Put `recomplauncher.json` at the top of your release zip, next to your
   executable. It also provides a fallback for AppImages without valid embedded metadata.
   A plain `.exe` can't carry the file: ship a zip with both.
3. **The catalog's copy of your release's file.** recomplauncher.com reads the file in each of your
   releases and carries it, so players see what your game does before they download it. It's
   used for exactly that release: an older install that shipped without a file never gets a
   newer release's. Put it in every one of your downloads: one without a file only
   sometimes gets the copy from another. A Mac never uses another download's copy when everything in
   its `start.program` and `prepare.program` ends in `.exe`, `.bat`, `.cmd`, `.msi` or `.AppImage`:
   the game installs and plays there as one without a file. A copy that names no program still counts
   on a Mac.

A file only in your repo (on GitHub, GitLab, Forgejo or anywhere else) is never read: ship it in
your release. Only your release's file is credited to your project ("From the project" in Launcher
Support).

Keep `recomplauncher.json` in your repo all the same, and have your release workflow or packaging
script copy it into every release: at the top of the zip, and at the AppImage root. Don't add it to
the archive by hand each time. A release made by hand forgets the file or ships an old copy.

The file is your choice: without one, your game stays in the store as it is, and players set it up
the way your README says. The store adds no profiles for active projects. Only for a project that
is stale or abandoned, and only when it's critical, can it turn on a profile of its own, by hand.
It's tied to one release, and when your release does have a file, ours only fills in a part yours
leaves out entirely (a save folder, say), never anything you wrote. Launcher Support marks those
parts as RecompLauncher's. Its mods part (`mods`, and where mods go in `folders.mods`) is the
game's, not one build's, so a player on another release keeps the Mods tab; the rest of it stays
with its release. Ours' mods folder comes only with ours' `mods`: when your file has `mods` of its
own, your loader decides where mods go. If a release of yours can't load mods, say so in its own
file, and ours stays out of that release:

```json
{ "format": 1, "mods": false }
```

The Easy Setup tag (and the Easy Setup filter and rows) shows on a game the launcher sets up from
your own file, or from a profile the store turned on by hand for it. A game still set up from an
older profile of the store's sets up the same way, without the tag. The launcher works all of this
out in one place, the same before and after install, and both of its windows (desktop and Big
Picture) only show its answer.

### AppImages

The launcher reads `/recomplauncher.json` directly from the AppImage's SquashFS or DwarFS payload.
It does not execute or mount the image to inspect it, and writes no extracted JSON sidecar.
Settings, save and folder paths still start from the installation directory (`{install}`),
not from the internal filesystem.

**On Linux the launcher never runs an AppImage.** Every game plays from a plain folder: your
AppImage is unpacked at install with the launcher's own reader (no FUSE, and nothing of the image
runs), the AppImage file is deleted, and the game starts from its `AppRun`. SquashFS AppImages and
DwarFS ones (what pkgforge's Anylinux tooling and Tauri's portable AppImage write) both work. This is the
same in the AppImage, .deb, Arch, Nix and Flatpak builds of the launcher (the sandbox's other
differences are in [Your recomp in the RecompLauncher Flatpak](FLATPAK.md)).

**Why a plain folder.** An AppImage normally runs by mounting itself, and that gets in the way of
a game a launcher looks after:

- **It needs FUSE, and the Flatpak can't mount at all.** An AppImage mounts its files through
  FUSE, which not every system has set up (older runtimes want FUSE 2, which many current
  distributions no longer install). Inside the RecompLauncher Flatpak's sandbox nothing can be
  mounted. An unpacked folder needs neither.
- **A mount is read-only and moves.** Every start mounts the image at a new `/tmp/.mount_*` path,
  and nothing can be written there. A game or setup step that writes next to itself (a settings
  file, a cache, a downloaded SDK) stops with "Read-only file system", and a path saved during one
  run points nowhere the next time. An unpacked folder stays put and can be written to.
- **Updates, saves and mods need files they can reach.** The launcher updates a game file by file
  and all at once (an update that's cut off leaves the game exactly as it was), keeps a game's
  `{data}`, settings and saves with it, backs saves up and syncs them, and installs mods into the
  game's folder. All of that works on a folder, not on a sealed image.
- **Nothing to mount, nothing left behind.** Play starts the game straight away, with no mount
  first, and a crash never leaves a mount hanging.

So your AppImage is, for the launcher, a way to ship a folder. It has to run from that folder: see [Your AppImage has to run unpacked](#your-appimage-has-to-run-unpacked).

- The AppImage's contents (`AppRun`, `usr/`, the `.desktop` file, an embedded
  `recomplauncher.json`) become the game's folder.
- The game starts from `AppRun`, with `APPDIR` set to the game's folder, `OWD` to the folder it
  starts in and `ARGV0` to `AppRun`, as the AppImage runtime would set them. **`APPIMAGE` is not
  set**, since there's no AppImage file. Read your release's own files from `APPDIR` or your own
  program's path (`/proc/self/exe`), never from `APPIMAGE` or a mount point, but write nothing
  there: beside your program is `{install}/usr/bin`, where an update replaces every file your
  release ships and backups, cloud saves and Uninstall keep only what your manifest names (see
  [Where your game writes](#where-your-game-writes)). Don't update yourself through `APPIMAGE`:
  updates come from your releases through the launcher.
- Put quotes around `$APPDIR` in your `AppRun` and its hooks, because the player's folder can have a
  space (the normal one, `Recomp Library`, has): `"$APPDIR/usr/bin/game"`. A script that doesn't is
  given a link to the folder, without a space, as `APPDIR`.
- A `start.program` or `prepare.program` that names a program inside the AppImage instead (`mkw`,
  `usr/bin/game`) starts without your `AppRun`. It gets `APPDIR` and `OWD` the same way, and the
  library folders your AppImage brings (`lib`, `lib64`, `usr/lib`, `usr/lib64` and
  `usr/lib/<arch>-linux-gnu`, those that exist) go first on `LD_LIBRARY_PATH`, as most `AppRun`s
  do. Anything else your `AppRun` sets up, it doesn't get: set it in `start.env`, or link your
  program with an rpath of `$ORIGIN/lib`. Naming the AppImage is safer: name a program inside it
  only when that program runs on its own, and developer tools warn when you do.
- Links inside your AppImage are kept as links, with their targets exactly as you packed them,
  the way `unsquashfs` and `--appimage-extract` keep them. That includes a link to an absolute path
  or out of the AppImage (`../../`), for example a Nix-built AppImage's `entrypoint` into the
  `/nix/store` its `AppRun` mounts. The launcher's log names them. A link like that only works if
  your `AppRun` brings along what it points at. Unpacking never writes through a link, and
  uninstalling, moving, updating or sizing the game takes the link itself, never what it points at.
- If your AppImage won't unpack (an old type-1 image, or a damaged one), the launcher installs your
  release's tarball instead, when it has one. Without one,
  the install stops and tells the player why. It never falls back to running the AppImage.
- A release with several AppImages unpacks each into a folder named after it
  (`MyGame-Editor-x86_64.AppImage` into `MyGame-Editor-x86_64/`, started from its `AppRun`). Ship
  one when you can.
- A file named like an AppImage that isn't one (a start script you keep under an older name, say)
  stays a plain file: it isn't unpacked, and Play never takes it for the game's AppImage. A
  download that is itself such a file isn't installed: the release's tarball is, when it has one.
- An AppImage a player already has comes in the same way: Settings > Bring Your Games unpacks it into
  their Recomp Library and leaves their file where it is.

Use the AppImage's filename in `start.program`, for example:

```json
"start": {
  "program": ["MyGame-x86_64.AppImage"],
  "args": ["{input:game}"]
}
```

Program entries ending in `.AppImage` in `start` and `prepare` are rebound to the actual
installed filename, so renaming the download does not break launch. Once the AppImage is
unpacked, the same entry starts its `AppRun`, so you never need to name `AppRun` or an internal
path such as `usr/bin/game` yourself.

Embedded lookup applies when the install folder contains exactly one regular `.AppImage`
file at its top level (case-insensitive extension). With multiple AppImages it does not
guess: the adjacent profile and catalog fallback continue to work. The manifest must be
a regular file no larger than 1 MiB, with `format: 1`. Gzip, XZ, Zstandard and LZ4 SquashFS
compression are supported, and DwarFS with Zstandard (its usual compression). Missing, malformed or unsupported metadata falls back to the
adjacent manifest and then the catalog. Replacing the image is reflected on the next read;
there is no extracted copy to become stale.

Developer tools identify the embedded source and check the profile actually in use. When
`start.program` or `prepare.program` names a program inside your unpacked AppImage instead of the
AppImage, they say so in yellow: it starts without your `AppRun`.

The same file uploaded twice, once without the version for `releases/latest/download` links
(`Game-1.2.0-x86_64.AppImage` and `Game-x86_64.AppImage`), is one build: the launcher installs
the one that names its version. GitHub's SHA-256 of each file
says they're the same.

#### Your AppImage has to run unpacked

Make sure the folder you pack into your AppImage runs from wherever it's unpacked.

Try it the way the launcher runs it, from a terminal in some other folder:

```sh
./MyGame-x86_64.AppImage --appimage-extract    # unpacks into squashfs-root/
cd /tmp
env -u APPIMAGE ~/squashfs-root/AppRun         # the path where it unpacked
```

Start any program your `recomplauncher.json` names inside the AppImage the same way
(`env -u APPIMAGE ~/squashfs-root/usr/bin/game`), and run your setup step too if you have one.

- **Find your files from where you are.** Use `APPDIR` or `/proc/self/exe`, never `APPIMAGE`
  (it isn't set) or a `/tmp/.mount_*` path (there's no mount).
- **Bring your libraries, and find them however you're started.** Start through your `AppRun`
  (name the AppImage in `start.program`), or link your program with an rpath of `$ORIGIN/lib`
  (`-Wl,-rpath,'$ORIGIN/lib'`) so it finds what you ship without `LD_LIBRARY_PATH`. If your
  `AppRun` does set `LD_LIBRARY_PATH`, it reaches every program it runs, the system's `cp` and
  `mkdir` too: leave system libraries such as `libpcre2` out of what you bundle.
- **Your folder can be written to.** Unpacked, it's a plain folder in the player's library. Don't
  copy your program somewhere else to run it, or assume your own folder is read-only: a game
  that moves itself to `~/.local/share` keeps its build, settings and saves outside the launcher's
  folder, and starts differently depending on how it's started. Write where
  [Where your game writes](#where-your-game-writes) says.
- **Keep links relative and inside the AppImage.** One that points out of it is kept as you packed
  it, but it only works if your `AppRun` brings along what it points at.

### Mac apps

Put your `.app` at the top of a zip, with `recomplauncher.json` beside it, and say the system in
the name (`MyGame-1.2.0-macos-arm64.zip`) so it's picked over a disk image. Links inside the app,
like a framework's `Versions/Current`, are kept. Name the app in `start.program` and
`prepare.program`; the launcher runs the program its `Info.plist` names:

```json
"start": { "program": ["MyGame.app", "MyGame-x86_64.AppImage"] },
"prepare": { "program": ["MyGame.app", "MyGame-x86_64.AppImage"], "args": ["--prepare", "--game", "{input:game}"] }
```

The first entry that exists on the player's system runs, so one file covers a Mac and Linux.

If your game updates itself (Sparkle, say), skip that when `RECOMPLAUNCHER` is set: the
launcher installs your releases over the app, and two updaters on one app fight.

Three examples are worth reading:

- [fifawc14.json](examples/fifawc14.json): 2014 FIFA World Cup (Xbox 360), with a settings file
  and eight settings
- [streetball.json](examples/streetball.json): NBA Street Vol. 2 (PS2), with settings passed on
  the command line
- [achievements.json](examples/achievements.json): a made-up game with [achievements](#achievements)
  and leaderboards

Add `"$schema": "https://recomplauncher.com/schema/recomplauncher.json"` at the top and your
editor will complete fields and flag mistakes as you type. The schema is also in this folder:
[recomplauncher.schema.json](recomplauncher.schema.json).

## Launch: plays from RecompLauncher

```json
{
  "$schema": "https://recomplauncher.com/schema/recomplauncher.json",
  "format": 1,
  "repo": "you/your-recomp",
  "inputs": [
    {
      "id": "game",
      "label": "Your disc image (.iso) of the USA release, serial SLUS-20651.",
      "formats": [{ "type": "file" }],
      "check": { "iso9660": "SLUS_206.51" }
    }
  ],
  "start": {
    "program": ["bin/game.exe", "game.exe"],
    "args": ["--iso", "{input:game}"]
  }
}
```

What the player sees:

1. They install your recomp. If the launcher already found their copy in one of their game
   folders, it offers that one. Otherwise they drop the disc image on the setup screen, or pick
   it or its folder.
2. The setup screen checks it's your game and writes your settings. A copy with known good dumps
   (`dumps`) is read whole too, for the verified badge.
3. "Ready to play", with Play and Settings. Play starts `start.program` straight away.

That's one of two roads, and the only one that reads this file's setup. A player can also turn
Easy Setup off for your game (Skip Easy Setup). Then Play runs your release's program, or the one
they picked under Manage → Game Executable, with their launch options, and nothing else: no copy,
no `prepare`, no `start.args`, and in a release with several games no game's `args`, whichever
game they pressed Play on. Your own launcher window, if you have one, does the rest:

```json
"start": { "program": ["bin/game.exe"], "args": ["--iso", "{input:game}"] }
```

with Easy Setup on runs `bin/game.exe --iso <their disc>`; skipped, it runs `bin/game.exe` alone.

### `inputs`: the player's copy

Every file the launcher asks the player for is a named input. **The top-level `game` field is
deprecated** (still read until RecompLauncher 1.0, as the input `game`); **the input named `game`
is the new way.** The same word, two things: write the copy as an entry in `inputs`, never as
`"game": { ... }`. The player's copy is the big box on the setup screen; the rest are rows under
it. [SETUP-INPUTS.md](SETUP-INPUTS.md) has all of them.

Which input for which file:

1. **A game that is one file (or one folder):** one input, `"id": "game"`, `"role": "game"` (the
   default role), passed as `{input:game}`.
2. **A game on several discs:** every disc has `"role": "disc"`, ids `disc1` to `discN`, labels
   `Disc 1` to `Disc N`, and no input has role `game`. The launcher makes Disc 1 the copy box by
   itself. Give every disc a `check`. Don't give every disc role `game`: only the first would be
   the copy box, and the Discs step, the "Insert your discs" heading and the "N of N discs
   selected" count all go by role `disc`.
3. **DLC:** `"role": "dlc"`, `"optional": true`, one input per package (`dlc1`, `dlc2`, ...).
4. **An update:** `"role": "update"`, usually with `into` and `name` (where the game reads it).
   When your game input accepts `.nup` and the player's .nup holds the update or DLC, those rows
   show as included and their `{input:...}` arguments are left out, even for a required update:
   your setup reads them from the .nup ([SETUP-INPUTS.md](SETUP-INPUTS.md#an-update-or-dlc-in-the-players-nup)).
5. **Keys:** `"role": "key"` with `"formats": [{"type": "file", "extensions": ["keys"]}]`, one input
   per file: prod.keys and title.keys are two rows (a profile can have up to 32 file or folder
   inputs). The player picks them for this game; nothing is kept for every game. **A recomp for
   either Switch console should accept `.nup` first, the preferred format on both Switch consoles
   (unencrypted, no keys, and it can hold the update and DLC), and for a Switch NSP or XCI, ask
   for keys**, by naming them in `requires` on that format. [Recomp Standards](#the-basics) says
   why, and names the tools a player makes a .nup with:

   ```json
   { "id": "game", "label": "Your game (.nup, or .xci/.nsp with keys)",
     "formats": [{ "type": "file", "extensions": ["nup"] },
                 { "type": "file", "extensions": ["xci", "nsp"], "requires": ["prod", "title"] }] },
   { "id": "prod", "label": "Your Switch's prod.keys", "role": "key",
     "formats": [{ "type": "file", "extensions": ["keys"] }] },
   { "id": "title", "label": "Your Switch's title.keys", "role": "key",
     "formats": [{ "type": "file", "extensions": ["keys"] }] }
   ```

   The schema no longer accepts the old `"shared": "switch.prod-keys"` / `"switch.title-keys"`.
   Launchers still read it in files that are out already; change it in your next release. The Wii U
   common key is still `"shared": "wiiu.common-key"`. See
   [SETUP-INPUTS.md](SETUP-INPUTS.md#keys-only-for-xcinsp-never-inferred-from-the-extension).
6. **A folder input only when the copy is a folder:** an extracted PS3 game, or a Switch game's
   `exefs` and `romfs`. Never a folder of discs or DLC (see "One file per input" below).
7. **One other file or folder only your project needs** (a console's firmware folder your setup
   reads for an NSP): `"role": "other"`, with a `label` and a `help` line. The launcher passes it
   unchecked, so your setup checks it and says when it's wrong (`wrong-input`, under `prepare`).
   A format's `requires` can name it, so it's asked for only for that format. Never for the game,
   a disc, DLC, an update or keys. See
   [SETUP-INPUTS.md](SETUP-INPUTS.md#a-file-or-folder-only-your-project-needs-role-other).

- `id`: its name, used as `{input:<id>}` wherever paths fill in: `game` when the game is one
  file, `disc1`..`discN`, `dlc1`.., `update`.
- `label`: what to ask for. Name the region or serial if only one works.
- `help` (optional): a line under the label on the setup screen, like where the player finds it.
- `formats`: `[{ "type": "file" }]`, `[{ "type": "folder" }]`, or both for either. A file format can
  list `extensions` (without the dot).
- `check`: how to tell it's the right game, checked when the player picks it. Use whichever fits:
  - `file`: a file that should be in the folder, like `"default.xex"`.
  - `xdvdfs`: a file on an Xbox 360 disc image.
  - `iso9660`: a file in the top folder of a PlayStation 2 (or any ISO 9660) disc image. Raw CD
    sectors (a PlayStation `.bin`) work too, and a `.cue`, `.gdi` or `.m3u` is checked through
    its data tracks.
  - `nup_build_id`: the build ID of a Nintendo Switch or Switch 2 `.nup` package, e.g. `"e0f3ccfa"` (hex,
    at least 8 digits; a prefix of the full 64-digit ID is fine). It is read from the `exefs/main`
    of the package's newest title, from the table rows leading to it and the first 96 bytes of that
    file only, never the whole package, and a folder with `exefs/main` is read the same way. The
    file is recognised by its contents, not its extension. This is a content check only: it needs
    and adds no keys, and nothing is copied. A wrong build is refused with the build it found. Give
    it both formats, file and folder. A Switch NSP, XCI, NSZ or XCZ isn't read for it (see below).
  - `ids`: the IDs your game reads, as on the copy (see [IDs for each console](#ids-for-each-console)
    below). Another game's copy is refused with the ID it has. For an Xbox 360 game, use this
    rather than `file: "default.xex"`: every Xbox 360 disc has that file, so only the ID tells the
    games apart. For a PS4 game, list every region's title ID next to `file: "eboot.bin"`: every
    PS4 game has an `eboot.bin`, and a game's own title often has an edition or subtitle your
    catalog name doesn't, so the ID is how the launcher finds the player's folder. The developer
    check warns when a check by `eboot.bin` or `param.sfo` lists no `ids`.

  A check covers the whole input, not one format. When one input takes copies from two consoles
  (a Switch game or a PS4 folder, say), list both consoles' IDs in `ids`. `nup_build_id` is
  checked only on a folder and a `.nup` file, the copies a build can be read from without keys.
  A Switch NSP or XCI is checked by `ids` and `dumps` instead, never refused for its build, so an
  input that takes a folder or an NSP/XCI can have both: `nup_build_id` tells the base game's
  folder from an update's, and `ids` and `dumps` check the NSP/XCI. A Switch NSZ or XCZ isn't
  refused for its build either, and `ids` checks it the same way (from an NSZ's ticket, else the
  title ID in its name). `dumps` of an NSP or XCI never match its compressed copy, which is only
  noted at setup, never refused. Any other file is refused
  with it set, and every folder is read as a Switch build, so don't set it on an input that also
  takes another console's copy.

#### IDs for each console

`ids`, `nup_build_id` (a Switch build) or `n64_id` (an N64 cartridge) tells the launcher which game
a copy is: it finds the player's copy in their game folders and refuses another game's. A
`check.file`, an `xdvdfs` or `iso9660` path, or a region alone only says a file is there. Write the ID as the copy has it; dashes, spaces and
case don't matter (`"SLUS-21501"` and `"slus21501"` are the same).

For an installed Mac application, use the exact, case-sensitive `check.mac_bundle_ids` option on a
[folder input](SETUP-INPUTS.md#checking-placing-and-unpacking-a-file).

| Console | What to write in `ids` | Example | Where to find it on your copy |
| --- | --- | --- | --- |
| GameCube, Wii | The disc ID, or its first 3 letters for every region | `"GZ2E01"`, `"GZ2"` | The first 6 bytes of the disc; Dolphin shows it as the game's ID |
| Wii U | The title ID of a `.wua` (16 hex digits, `00050000…`) | `"00050000101C9400"` | Cemu's game list (not read from `.wux` or `.wud`) |
| Switch, Switch 2 | The title ID, and `nup_build_id` for one exact build | `"0100F2C0115B6000"` | An extracted game's `exefs/main.npdm`, an NSP's or NSZ's ticket, or the title ID in brackets in an XCI's, XCZ's or `.nup`'s file name (`[0100…]`, `[04…]` for Switch 2) |
| N64 | The cartridge's 4-letter game code; `n64_id` instead takes only its 2-letter cartridge ID | `"NSME"` (`n64_id`: `"SM"`) | The ROM header, at 0x3B |
| 3DS | The title ID (16 hex digits, `00040000…`) | `"0004000000030100"` | The header of the `.3ds`, `.cci`, `.cxi` or `.cia` |
| DS, Game Boy Advance | The 4-letter game code with its region letter | `"ACVE"`, `"BPEE"` | The ROM header of the `.nds` or `.gba` |
| PlayStation, PS2 | The disc's serial | `"SLUS-21501"` | `SYSTEM.CNF` on the disc (the `BOOT` line), or the case |
| PS3 | The title ID (`BL…`/`BC…` for discs, `NP…` for PSN games) | `"BLUS30443"` | `PARAM.SFO` in the game folder, usually also the folder's name |
| PS4 | Every region's title ID | `"CUSA00242"` | `sce_sys/param.sfo`, usually also the folder's name |
| PS5 | The title ID | `"PPSA21559"` | `sce_sys/param.json` |
| PS Vita | Every region's title ID | `"PCSE00001"` | `sce_sys/param.sfo`, usually also the folder's name |
| Xbox 360 | The title ID (8 hex digits) | `"4D5307FA"` | The header of the `default.xex` on the disc or in the folder |

Not read yet: original Xbox, NES, SNES, Genesis and the other cartridge consoles in
[GAME-SCANNER.md](GAME-SCANNER.md). Use `dumps` for those; an `ids` the launcher can't read off
the copy isn't checked.

A disc image, then an extracted PS4 game with every region, then an Xbox 360 disc, then a 3DS copy:

```json
{ "id": "game", "label": "Your disc image (.iso)", "formats": [{ "type": "file", "extensions": ["iso"] }],
  "check": { "ids": ["GZ2E01", "GZ2P01"] } }
```

```json
{ "id": "game", "label": "Your game folder (CUSA02320, CUSA02343 or CUSA02344)", "formats": [{ "type": "folder" }],
  "check": { "file": "eboot.bin", "ids": ["CUSA02320", "CUSA02343", "CUSA02344"] } }
```

```json
{ "id": "game", "label": "Your disc image (.iso)", "formats": [{ "type": "file", "extensions": ["iso"] }],
  "check": { "ids": ["4D5307E6"] } }
```

```json
{ "id": "game", "label": "Your 3DS ROM (.3ds, .cci, .cxi or .cia)", "formats": [{ "type": "file", "extensions": ["3ds", "cci", "cxi", "cia"] }],
  "check": { "ids": ["0004000000030100"] } }
```

The same check is how the launcher finds copies in the player's folders, so a disc image named
`backup-07.iso` is still found. A copy is checked when the player picks it, never again on Play.
Which files and IDs the launcher reads for each console is in [GAME-SCANNER.md](GAME-SCANNER.md).

**One file per input, one argument per file.** Each disc image, DLC package or update is an input
of its own, and your game gets each one through an argument of its own, the flag and the file
together: `--disc1={input:disc1}`, `--disc2={input:disc2}`, `--dlc1={input:dlc1}`. Don't ask for a
folder of discs or DLC and pass that folder. A folder input is only for a copy that is a folder: an
extracted PS3 game, or a Switch game's `exefs` and `romfs`. With the flag and the file in one
argument, an optional file the player didn't pick leaves its whole argument out.

```json
"inputs": [
  { "id": "disc1", "label": "Disc 1", "role": "disc", "formats": [{ "type": "file", "extensions": ["iso"] }], "check": { "ids": ["SLUS-21501"] } },
  { "id": "disc2", "label": "Disc 2", "role": "disc", "formats": [{ "type": "file", "extensions": ["iso"] }], "check": { "ids": ["SLUS-21502"] } },
  { "id": "dlc1", "label": "The Lost Levels DLC (.pkg)", "role": "dlc", "optional": true, "formats": [{ "type": "file" }] }
],
"start": { "program": ["game.exe"], "args": ["--disc1={input:disc1}", "--disc2={input:disc2}", "--dlc1={input:dlc1}"] }
```

**CD games kept as several files.** The launcher finds a `.cue` (with its `.bin` tracks), a `.gdi`
or an `.m3u` as one copy. If your game reads that sheet, name it in `label`, and `{input:game}` is the
sheet. Otherwise `{input:game}` is the disc's first data track, the `.bin`, so a game that reads single
disc images still gets one:

```json
{
  "id": "game",
  "label": "Your dump of the USA release (SLUS-00797): pick the .cue file, with its .bin tracks beside it.",
  "formats": [{ "type": "file" }],
  "check": { "iso9660": "SLUS_007.97" }
}
```

Leave the inputs out if your recomp finds the game itself.

A manifest from before may write the copy as `game` (with `kind`, `label`, `check`, `dumps` and
`update`). It still reads, as the input `game` (and `update`), but it's no longer part of the SDK,
and RecompLauncher 1.0 stops reading it: move it before then. The Developer tab shows your file
with it moved into `inputs`, ready to copy.

**A second pick: the game's update.** When the game needs something beside the player's copy,
picked on its own (a title update, or a PS4 update folder kept apart from the game), add an input
with role `update`. The launcher asks for it with the copy and puts it in your folder:

```json
"inputs": [
  { "id": "game", "label": "Your game folder (CUSA00341).", "formats": [{ "type": "folder" }],
    "check": { "file": "eboot.bin", "ids": ["CUSA00341"] } },
  { "id": "update", "label": "Your 1.02 update folder.", "role": "update", "optional": true,
    "formats": [{ "type": "folder" }], "into": "update" }
]
```

- `into`: the folder inside your release it goes in.
- `name`: the name it must have there (it's put in under this name). Without a `sha256`, a file with
  another name is refused.
- `sha256`: the one known file, checked when it's picked. Only a file picked for an input with
  role `update` is checked against it: a folder isn't, and no other role is.
- `optional`: the game plays without it, so the player can skip it.

### `start`

- `program`: paths inside your release. Of those in it, the first made for the player's system runs:
  a `.exe`, `.cmd` or `.bat` on Windows, any other (a `.sh`, an AppImage, a Mac app) on Linux and
  Mac. With none for their system, the first one there runs (through Proton on Linux).
- `args`: always passed. Players can add their own launch options after yours. Your game starts in
  its program's own folder: for a `program` in a subfolder, write a path to another file of your
  release as `{install}/...`.
- `env`: environment variables for your game, written as names and values. Paths fill in like
  everywhere else. Names are letters, digits and `_`; system ones like `PATH` can't be set.
  Players can set their own variables in their launch options (`NAME=value %command%`); theirs
  come after yours, so a player's value wins. They can also start your game through another program
  (`gamemoderun %command%`); it gets your program, arguments and variables unchanged.
- `opens`: `"game"` or `"launcher"`, what the player sees first after pressing Play. See
  [`opens`](#opens-what-play-opens) below.

```json
"start": {
  "program": ["MyRecomp.exe"],
  "args": ["--iso", "{input:game}"],
  "env": { "MYRECOMP_DATA": "{data}" }
}
```

A Windows build that needs one of Microsoft's own DLLs where Proton's built-in copy falls short
(like `d3dcompiler_47.dll`, whose built-in copy can't compile every shader) ships that DLL next to
its program, if Microsoft lets it be passed on, and tells Proton to load it with
`WINEDLLOVERRIDES`. Windows ignores the variable. The launcher doesn't install DLLs into the
Proton prefix for a game.

```json
"start": {
  "program": ["MyRecomp.exe"],
  "env": { "WINEDLLOVERRIDES": "d3dcompiler_47=n,b" }
}
```

Every game the launcher starts also gets these, whether it has a `recomplauncher.json` or not:

| | |
| --- | --- |
| `RECOMPLAUNCHER` | `1` |
| `RECOMPLAUNCHER_VERSION` | The launcher's version, like `0.75.0-beta.1` |
| `RECOMPLAUNCHER_MODE` | `bigpicture` when Play was pressed in Big Picture mode, else `desktop` |
| `RECOMPLAUNCHER_PAD` | The controller plugged in: `xbox` or `playstation` |

Use them to fit in: skip your own launcher window, open full screen with your controller menus
when the mode is `bigpicture`, and show the right button glyphs from the first frame.

A game with a `recomplauncher.json` also gets `RECOMPLAUNCHER_DATA`: its `{data}` folder, made
before it starts (see [Where your game writes](#where-your-game-writes)). Through Proton on Linux
it's given as Windows names it (`Z:\...`).

#### `opens`: what Play opens

Say what a player sees after pressing Play, once Easy Setup is done: the game itself, or your own
launcher window first.

```json
"start": {
  "program": ["MyRecomp.exe"],
  "args": ["--play", "--iso", "{input:game}"],
  "opens": "game"
}
```

| When the player presses Play | Write |
| --- | --- |
| The game opens | `"opens": "game"` |
| Your launcher starts the game without showing its window | `"opens": "game"` |
| A window only shows progress, such as preparing shaders, and the game then starts by itself | `"opens": "game"` |
| The game opens on a title screen or its own settings menu | `"opens": "game"` |
| Your launcher's window opens, and the player presses Play again | `"opens": "launcher"` |
| A window opens where the player picks one of several games | `"opens": "launcher"`. Better: give each game its own entry in [`games`](#games-several-games-or-one-game-for-several-consoles), and put the line there |

- **To skip your launcher**, start the game with an option like `--play`, or have your program check
  for `RECOMPLAUNCHER=1`.
- **Preparing shaders or other files first?** Best is to show the progress in the game's own window,
  fullscreen if the player plays that way, as current games do before their menu. A separate launcher
  window that only shows progress is accepted too, as long as the player doesn't have to press
  anything.
- **Settings that are only in that window** belong in a menu inside the game, or in
  [`settings`](#settings-what-the-player-can-change).
- **RecompLauncher doesn't test the line.** Press Play once and see if the game starts without another press.
- **Without the line, a game can't get Full Support.** `"launcher"` doesn't count for it either.
- **With a `games` list**, write the line on each game there. The one in `start` isn't read then.

### Paths

These fill in anywhere a path, an argument or a value is written, but not in `start.program` and
`prepare.program`, whose paths always start in your release:

| | |
| --- | --- |
| `{install}` | Your game's folder |
| `{data}` | `{install}/recompdata`: everything your game writes (see [Where your game writes](#where-your-game-writes)) |
| `{input:<id>}` | A file the player picked, by its input's id. For the copy (`{input:game}`): the .iso or the folder; for a .cue, its .bin unless `label` names .cue. While the player hasn't picked it, the argument, variable or settings key it's in is left out |
| `{documents}` | Documents. Read only, never written to |
| `{local}` | AppData\Local, or ~/.local/share. Read only, never written to |
| `{config}` | AppData\Roaming, or ~/.config. Read only, never written to |
| `{appdata}` | Where the system keeps programs' own data, the folder SDL-based games save in: AppData\Roaming, Application Support on a Mac, ~/.local/share on Linux. Read only, never written to |
| `{home}` | The user's home folder. Read only, never written to |
| `{pad}` | The controller plugged in: `xbox` or `playstation` |
| `{game}`, `{game_id}` | A game the player added, only with [`player_games`](#player_games-files-the-player-adds): its file, in `args` there, and its id, in `args`, `saves` and `config` |

Your game may read an old file from `{documents}`, `{local}`, `{config}`, `{appdata}` or `{home}`,
but it writes only in `{install}` and `{data}` ([Where your game writes](#where-your-game-writes)).
A path to one of them in `saves`, `config`, `folders`, `start`, `prepare.args`, `prepare.env` or
`prepare.done` is an error in the Developer tab.

A Windows build played through Proton or Wine on Linux gets the folders Windows has there, inside the
prefix, not Linux's own. In an argument, a variable or a settings value it gets them as Windows names
them: `{local}/MyRecomp` becomes `C:\users\steamuser\AppData\Local/MyRecomp`.

Where a file can be in more than one place, write a list. The first entry whose `if` exists is
used, and an entry without `if` is the fallback. Here the Windows build names its settings file
differently from the Linux one:

```json
"file": [
  { "path": "{data}/Game.ini", "if": "{install}/MyRecomp.exe" },
  { "path": "{data}/game.ini" }
]
```

A list isn't for keeping an old place after a move: see [Moving to `{data}`](#moving-to-data).

### `saves`

Where your game keeps its saves. The launcher copies them after every session (the newest ten stay
on the player's PC), and players who sign in can send them to their account and pick up on another
PC. List folders, single files, or files matching a `*` pattern:

```json
"saves": ["{data}/saves", "{data}/settings.toml"]
```

A `*` matches files in the last part of the path only, like `{data}/saves/*.sav`. One in a folder
before it (`{data}/profiles/*/saves`) matches nothing, so nothing would be backed up: the
Developer tab shows it as an error. List the folder above it instead (`{data}/profiles`).

A folder that ends with a slash, like `"{data}/saves/"`, is made by the launcher before every start
(RecompLauncher 0.95 Beta 4 and later), for a game that saves only in a folder that's there already.
It has to be in `{data}` or `{install}`. The same goes for the `saves` of one of your
[`games`](#games-several-games-or-one-game-for-several-consoles).

Its `{data}/cache`, and the launcher's own work folders, are never copied, even when you list the
whole of `{data}`. When a
player uninstalls the game, a copy of its saves inside its folder is made first, unless they ask
for the saves to go too, and its Saves tab puts it back after a reinstall.

Without it (and without a catalog entry that says), the launcher doesn't guess: the game's Saves tab
says it doesn't know where the game saves, and nothing is backed up or synced until the player picks
the folder. No copy can be made on uninstall either: the player is only warned that saves in its folder
go with it. So say where. Only list saves and small settings: game files, programs and archives are
never copied, and nothing over 64 MB (16 MB for a `.bin`).

When a save that was copied before grows past that, the player is told: its Saves tab says that
`world.sav` is too big to back up and is only on this PC. Cloud saves for the game are paused until
the file is smaller or gone, so no other PC gets a copy without it, and uninstalling leaves the game's
folder where it is. A place that names one file (`"{install}/world.sav"`) is watched like that from
the first day; in a folder or a pattern, a big file that never was a save isn't mentioned.

You can move them in a later release. Keep the same number of entries in the same order, and change
the path in place: a copy made from the old place goes into the new one when the player restores it,
or when the launcher brings back their cloud save because the new place is empty. From
`"saves": ["{data}/user"]` to this, a copy from before restores into the new folder:

```json
"saves": ["{data}/saves"]
```

Don't merge old entries into one or drop any: each old entry gets its own new place, in the same
order. Backups and cloud saves match entries by position, so a copy from before restores only into
the entry at the same position.

This only follows places your file or the catalog names, not ones the launcher noticed on its own.

#### Moving to `{data}`

When your game moves its data to `{data}`, list only the new place. Don't keep the old one anywhere
in `recomplauncher.json`, inside `{install}` or outside it: not in `saves`, `folders`, `config` or
logs, and not as an `if` that looks for an old copy. Don't copy the old files over yourself on first
start either. Change the `saves` entries in place as above: the launcher's save backups and cloud
saves carry the saves across, and a restore lands in the new place, when each old entry gets its
own new place inside `{data}`, in the same order. So this:

```json
"saves": ["%APPDATA%/MyGame/saves", "{install}/settings.toml"]
```

becomes this, not just `["{data}"]`:

```json
"saves": ["{data}/saves", "{data}/settings.toml"]
```

A line in your changelog telling existing players is enough. If a project still merges or drops
entries, copies from before won't restore into the new place, and its changelog line tells
existing players that. An entry or copy code that's there only for a one-time move
goes stale once everyone has moved, and nobody knows later whether it can go.

### `android_saves` and `android_saves_shared`: cloud saves on Android

RecompLauncher on Android backs up an Android build's saves only when they're in the phone's shared
storage, the folders a file manager shows. Android keeps every app's private folders (its internal
storage, `Android/data` and `Android/obb`) away from all other apps, the launcher included, so saves
kept there can't be copied. To have cloud saves on phones, write your saves under shared storage
(for example `/storage/emulated/0/MyGame/saves`, from `Environment.getExternalStorageDirectory()`,
after asking for All files access) and say where:

```json
"saves": ["{data}/saves"],
"android_saves": ["{storage}/MyGame/saves"],
"android_saves_shared": true
```

- `android_saves`: the Android build's save places, each starting `{storage}/`. Same rules as
  `saves`: folders, files, or a `*` in the last part only.
- `android_saves_shared`: `true` when the phone and PC builds save the same files, in the same
  number of places as `saves`, in the same order. The phone then uses the PC's cloud saves, so a
  player picks up on either. Leave it out when the files differ: the phone's copies stay apart.

An APK has no `recomplauncher.json`, so these go in the file in your PC release. The website can
also set them for a listing, and its setting wins when both exist.

### Save door: cloud saves for Android builds that keep saves private

Most Android builds save in their own private folders (SDL's pref path, Godot's `user://`, LÖVE's
save folder, `getFilesDir()`), which no other app can reach. Instead of moving your saves, add the
save door to your app. It's one Java file, with no library and no permission. It opens only the
folders you name, and only for launchers the player uses:

- **RecompLauncher** (its own package, signed with its own key) is let in from the start. Players
  get cloud saves with nothing to set up.
- **Any other launcher** asks once. Your game shows a small window with the launcher's icon, name
  and package name: "Let *Launcher* Use Your Saves?", with **Allow** and **Don't Allow**. Allow
  stays off for a moment and taps through other apps' windows don't count. The answer is kept with
  that launcher's signing key, so an app that copies its name gets nothing. An app using
  RecompLauncher's name with another key is never even asked about.
- **Nothing else** gets in: not other apps, not a launcher the player turned down.

So players keep their saves safe in whichever launcher they pick, and you add one file, not one per
launcher.

1. Copy [`docs/android/RecompSaveDoor.java`](android/RecompSaveDoor.java) unchanged into your app,
   at `src/main/java/com/recomplauncher/savedoor/RecompSaveDoor.java`. It works in a Kotlin app too.
2. Add this inside `<application>` in your `AndroidManifest.xml`, with your save folders:

```xml
<provider
    android:name="com.recomplauncher.savedoor.RecompSaveDoor"
    android:authorities="${applicationId}.recompsaves"
    android:exported="true">
    <meta-data android:name="recomplauncher.saves" android:value="{files}/saves" />
</provider>
<activity
    android:name="com.recomplauncher.savedoor.RecompSaveDoor$Allow"
    android:exported="true"
    android:excludeFromRecents="true"
    android:noHistory="true"
    android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboard|keyboardHidden|navigation|uiMode"
    android:theme="@android:style/Theme.Translucent.NoTitleBar">
    <intent-filter>
        <action android:name="com.recomplauncher.savedoor.ALLOW" />
        <category android:name="android.intent.category.DEFAULT" />
    </intent-filter>
</activity>
```

and this inside `<manifest>`, so your app can check RecompLauncher's key:

```xml
<queries>
    <package android:name="com.recomplauncher.app" />
</queries>
```

- `recomplauncher.saves`: your save folders, separated by `;`. Each starts with `{files}` (your
  app's internal files folder, `getFilesDir()`), `{data}` (your app's whole private folder) or
  `{external}` (your folder in `Android/data`, `getExternalFilesDir(null)`). Only plain folder names
  after it. Name the folder that holds your saves, not settings, caches, scripts or downloaded game
  data: a launcher you let in can read, replace and delete everything in it. Avoid plain `{data}`.
  The door never reaches your app's `shared_prefs`, `databases`, `code_cache`, `cache`,
  `no_backup`, `app_webview` or `lib` folders, whatever you name.
- The authority must be your package name followed by `.recompsaves`, or launchers won't find it.
- Phone and PC sharing saves: write `android_saves_shared: true` in the `recomplauncher.json` of your
  PC release, and name the same number of folders, in the same order, as your `saves`. Leave it out
  when your phone and PC builds save different files.
- `android_saves` (the folders in shared storage, above) wins when both are set.
- Optional: more launchers you trust from the start, without the window, in one more `<meta-data>`
  under the `<provider>`: `android:name="recomplauncher.saves.launchers"`,
  `android:value="com.example.launcher=<SHA-256 of its signing certificate>"`, several separated by
  `;`. The certificate is 64 hex characters; the colons `keytool` prints are fine too. It only adds
  launchers; it can't keep out one the player allowed.
- Optional: a "Launchers With Access" list in your settings. `RecompSaveDoor.allowedLaunchers(context)`
  gives the package names the player allowed, and `RecompSaveDoor.forget(context, packageName)`
  takes one back (it's asked again next time).
- Optional: the window in your players' languages. Add string resources named
  `recompsavedoor_title` (`Let %1$s Use Your Saves?`), `recompsavedoor_text` (`%1$s (%2$s) wants
  to read, replace and delete your %3$s saves to back them up. Only allow it if you installed it and
  trust it.`), `recompsavedoor_allow` (`Allow`) and `recompsavedoor_deny` (`Don't Allow`). `%1$s` is
  the launcher's name, `%2$s` its package name, `%3$s` your game's name. Without them it's English.

The launcher copies the files while your game is closed: before it plays and after you come back
from it. The player's answers are kept in your app's no-backup folder, never in a save folder, so
no launcher can write itself in through the door.

#### For launcher developers

The door is open to any launcher the player allows. To use it:

1. Find it: the game's package with a provider at `<package>.recompsaves`. Call `info`
   (`ContentResolver.call(content://<package>.recompsaves, "info", null, null)`). It answers
   `version`, `allowed` (true or false) and `ask` (the action below); `places`, the number of save
   folders, only when you're allowed.
2. Not allowed yet: start the game's Allow window with `startActivityForResult`, action
   `com.recomplauncher.savedoor.ALLOW`, the game's package set on the intent. `RESULT_OK` means
   the player allowed you; `RESULT_CANCELED` means not now. After Don't Allow it stays quiet for a
   day, and after any showing (Back too) for a minute. Ask when the player is looking at the game
   in your launcher, not in the background, and not straight after a button press.
3. Allowed: `list` gives `files` (paths like `0/slot1.sav`, the number being the save folder),
   `sizes` and `times`. Read a file by opening `content://<package>.recompsaves/0/slot1.sav` for
   reading. To write, open the same path with `.rl-part` added for writing, then call `move` with
   that path as the argument and `to` (the real path) in the extras. `delete` removes one file.
   `forget` takes back your own access (a Don't Allow still stands).

Every request is checked against your package name and signing key. Only touch the files while the
game is closed.

### `games`: several games, or one game for several consoles

`games` lists what your release plays. What players see depends on its shape:

| Your list | Players see | Example |
| --- | --- | --- |
| No list, or one entry | One game, as without `games` | A recomp of one game |
| Different games | A **pack**: each game is a game of its own | A whole series in one release |
| One game's copies for different consoles, joined with `edition_of` | **One game in several editions**: the player picks the edition they own | The same game from a Switch copy or a PS4 copy |
| Both: different games, one of them in editions | A pack, with that one game in editions | A series where one game also runs from another console's copy |

Two entries are editions only when they're the same game from different consoles' copies. Different
games (a sequel, a spin-off, a remaster with its own story) are a pack, even when they share a
console or an engine.

**A pack: several games in one release.** Players see each game as a game of its own: in the
Catalog, search and Home, with its own page (a "Part of" pill leads to the release's page) and its
own tile in the Library and Big Picture, with its own play time, achievements, pins and shortcuts.
Installing, updating and removing stay one thing for the whole release.

The release's own page lists its games under **Includes**. Its main button reads **Install** until
the release is installed, then **Installed · Choose a Game**. The release keeps its own name, even
with Show Game Names on (each game still shows its game's name). Its page shows an About only when
the website sets one for it, never a Wikipedia article, which would be about one of its games; each
game has its own About on its page.

```json
"games": [
  { "id": "gow2", "name": "Gears of War 2", "args": ["--game=gow2"], "opens": "game", "title_id": "4D53082D", "inputs": ["disc2"] },
  { "id": "gow3", "name": "Gears of War 3", "args": ["--game=gow3"], "opens": "game", "title_id": "4D530906", "inputs": ["disc3"] }
]
```

**Make artwork for the pack itself.** Without its own, a pack shows a collage of its games' covers,
since the art the website finds for it is often one of its games'. Its games need no artwork from
you, unless you want to make some: each game gets its art from the game it's paired with on the
website.

| Picture | Size | Where it shows | Without it |
| --- | --- | --- | --- |
| Cover | Upright, 600×900 (at least 300×450) | Its tile and its page | Four of its games' covers |
| Backdrop (the background) | Wide, 1920×620 or bigger (at least 1280×400); 3840 or more across also fits a 4K TV | Behind its page and on Home | A dim wall of its games' covers |
| Logo | PNG with a see-through background, at least 200×60 | In place of its name, in Big Picture, on the phone and on Home | Its name as text |
| Icon | Square, 512×512 (at least 128×128) | Its desktop shortcut and in Steam | The website's ordinary icon for it |
| Grid (the wide picture) | Wide, 920×430 (at least 460×215), with the pack's title in it | Wide tiles | Its backdrop with its logo or name, else four of its games' covers |

Use PNG, JPG or WebP, up to 8 MB each. You add them on the website, not in `recomplauncher.json`:
open your recomp in the [developer hub](https://recomplauncher.com/dev), press **Add Image** on each
picture under **Your Project's Pictures**, then **Save Changes**. You can send pictures with the
submit form too, and add or change any of them in the hub once your recomp is listed. These pictures
are the pack's project art: they show with Show Game Names on too, and only a picture the player
picked goes before them.

When fewer than two of a pack's games have a cover, there's no collage and the website's ordinary
cover shows. A game with no cover of its own shows the one you made for the pack. Without that, or
with Show Game Names on, it shows its name.

**One game in several editions.** List each console's copy as an entry, give every entry its own
`console`, and name the first entry in the others' `edition_of`:

```json
"games": [
  { "id": "switch", "name": "My Game", "console": "switch", "args": ["--game={input:switch}"], "inputs": ["switch"], "saves": ["{data}/switch/saves"] },
  { "id": "ps4", "name": "My Game: Complete Edition", "console": "ps4", "args": ["--game={input:ps4}"], "inputs": ["ps4"], "saves": ["{data}/ps4/saves"], "edition_of": "switch" }
]
```

This release is one game, not a pack: one tile, one page under your release's name. Until the player
picks an edition, its tiles and page say "2 editions" with each edition's console (pointing at it
lists them), the page's title is your release's name, and it says "Based on My Game or My Game:
Complete Edition". Once one is picked, they say "Nintendo Switch +1" (the page "Nintendo Switch
edition +1"), and the list marks it as the player's edition. See
[Editions](#editions-one-game-for-several-consoles) for what happens after.

**A pack with one game in editions.** The same rules, inside a pack's list. Here the pack has two
games, and the first one has a Switch and a PS4 edition:

```json
"games": [
  { "id": "one", "name": "My Game", "console": "switch", "args": ["--game=one", "--rom={input:one-switch}"], "inputs": ["one-switch"] },
  { "id": "oneps4", "name": "My Game: Complete Edition", "console": "ps4", "args": ["--game=one", "--rom={input:one-ps4}"], "inputs": ["one-ps4"], "edition_of": "one" },
  { "id": "two", "name": "My Game 2", "args": ["--game=two", "--rom={input:two}"], "inputs": ["two"] }
]
```

Players see a pack of two games: "My Game" (in two editions) and "My Game 2". Each entry's keys:

- `id`: 1 to 16 of `a-z` and `0-9`, unique in your release. The game's full id is
  `<recomp id>--<id>`, used for its achievements, play time and links
  (`recomplauncher://game/<recomp id>--<id>`). Once players have it, keep each id: a changed id
  is a new game to them. When recomplauncher.com already lists your games, use the ids it shows.
- `name`: shown on its tile. Keep it to 120 characters: recomplauncher.com cuts off the rest.
- `args`: added after `start.args` when this game is played. Without them Play opens your own
  menu, and the tile says to pick the game there. They can carry this game's files with
  `{input:id}`, and the [paths](#paths) like `{data}` and `{install}`, as `start.args` can; an
  argument whose file isn't chosen is left out. With Easy Setup skipped none of them are added,
  as `start.args` aren't: Play opens your own menu, and the tiles say to pick the game there:

  ```json
  { "id": "blue", "name": "Pokémon Blue", "args": ["--game=blue", "--rom={input:rom-blue}", "--saves={data}/blue"], "inputs": ["rom-blue"] }
  ```

  When Play opens your own menu, the launcher can't tell which game is picked there. Before Play
  it brings down every game's newer cloud save that needs no question, and after the session it
  copies and syncs the saves of every game (only the ones that changed get a new copy), so give
  each game its own `saves`. The session's play time counts for the release, not for the tile
  pressed, and no achievements session is opened.
- `opens`: what Play opens for this game, `"game"` or `"launcher"`, as
  [`opens` in `start`](#opens-what-play-opens). A game's page goes by its own line. The release's
  page says the game opens only when every entry says `"game"`, and that your launcher opens first
  when one says `"launcher"`. A game's editions answer together the same way.
- `title_id` (Xbox 360): this game's title id. Only its own unlock file, `<title_id>.toml`, is read.
- `inputs`: the ids of the setup inputs this game needs. Inputs no game lists are shared by all.
  Easy Setup for a game asks only for its own and the shared ones.
- `saves`: where this game keeps its own saves, like the top-level `saves`. Without it, the
  release's saves are shared by its games.
- `achievements`: this game's own [achievement list](#achievements-your-list-in-the-file). It needs
  `args`: without them the launcher can't tell which game is played, and nothing unlocks. Its
  [leaderboards](#leaderboards-scores-and-times) go beside it.
- `console`: this game's console: `"switch"`, `"ps4"`, `"n64"`, `"x360"` and so on, the short names
  recomplauncher.com uses. Shown on its tile and page. In a release with several games, give each
  game its own: a pack has no console itself, so the launcher works it out from its games ("Xbox
  360" when they're all on one, "2 Consoles" for a PS2 game and an Xbox 360 one), and the console
  filters find the pack under each. It's optional: without it the game shows the release's. Every
  edition of a game needs its own, the first one too.
- `edition_of`: the `id` of the entry this one is another edition of, when it's the same game for
  another console. See [Editions](#editions-one-game-for-several-consoles) below.

With one game or none, the release shows as one game, as before. Put the list in
the file in your release: a pack's games come only from there. Launchers older than 0.90 Beta 36
skip the list and show one tile.

#### Editions: one game for several consoles

How a game in editions plays, whether it's the whole release or one game of a pack:

- **Picking.** Easy Setup's first page asks "Which Edition Do You Have?", with each edition's art,
  console and name. Easy Setup then asks only for that edition's `inputs` (and the shared ones).
- **Playing.** Play runs the picked edition's `args`. The game wears that edition: its art, its
  console, and "Based on" its `name`. The page keeps your release's name.
- **One at a time.** The player plays one edition. Change Edition in the game's "…" menu (and its
  Options in Big Picture) switches, and Easy Setup asks for the new one's files. Once the new
  edition is set up, the old one's setup and its files are dropped: a copy the launcher kept inside
  the game folder moves to Game Copies first, and one elsewhere stays where it is. Saves and play
  time stay, so give each edition its own `saves` when their saves differ.
- **Shared setup.** A `prepare` step and `inputs` that no entry lists are the release's, shared by
  every edition. An edition is only ready once it was set up itself: another edition's setup doesn't
  count for it.
- **Steam and shortcuts.** One shortcut for the game; it plays the picked edition.

The rules: the first entry (the lead) has no `edition_of`, every other edition names the lead (not
another edition), and each edition has its own `console`, a different one each. The lead's id
stands for the whole game: the launcher keeps the player's pick under it. Once the game is out, keep
that id: don't rename or drop the first entry, and add new editions after it. An `edition_of` that
doesn't fit (an id that isn't in your list, a missing `console`, two editions for the same console)
is left out, and its entry shows as a game of its own; the developer tools say why. Launchers older
than 0.95 Beta 2 show each edition as a game of its own.

### `player_games`: files the player adds

For a program that plays files of the player's own, like an emulator. The player adds their files with
Add Games on its page, and each one becomes a game with its own tile, play time and saves. Your program keeps its own tile
beside them. The launcher never moves, copies or deletes the player's files.

```json
"start": { "program": ["MyPlayer.exe"], "args": ["--data", "{data}"] },
"player_games": {
  "types": ["iso"],
  "args": ["--play", "{game}", "--card={data}/cards/{game_id}"],
  "saves": ["{data}/cards/{game_id}"]
}
```

- `types`: the file types your program opens. For games that are a folder, give the whole name of the
  file inside that starts one: `["iso", "eboot.bin"]` takes every `.iso` and only the `.bin` files called
  `eboot.bin`, in any letter case. Such a game goes by its folder, and `{game}` is still the file.
- `args`: added after `start.args` when one of these games is played. One of them has to hold
  `{game}`, the player's file, or `{game_id}`, for a program that starts its installed games by their
  ID: `["--run", "{game_id}"]`. When your program is opened by itself, none of them are added.
  A player who skips Easy Setup gets them too, but not `start.args` or `config`: `args` alone should be
  enough to start the game.
- `saves`: where each game keeps its own saves, as [`saves`](#saves) but with `{game_id}` in the path.
  A slash at the end means the same there. Without `saves` here, the games share your program's
  `saves`.

`{game_id}` is 1 to 16 of `a-z` and `0-9`: the ID on the disc or cartridge when the launcher can read
it, else one made from the file's name. It's the same on every PC and when the player adds the game
again, so their saves are found. Two files with the same ID can't both have it: the one added second
goes by its file's name. A program that gets only `{game_id}` can be given such a made-up one: have it
say that it doesn't know the game.

`player_games` needs RecompLauncher 0.95 Beta 4 or later, `{game_id}` in `args` included.

A program that takes the save place from its settings file gets it in [`config`](#config-your-settings-files).
A value with `{game_id}` is written when one of these games starts, and left as it is when your
program is opened by itself:

```json
"config": [{ "format": "ini", "file": [{ "path": "{data}/player.ini" }], "always": { "Cards/Slot1": "{game_id}.card" } }]
```

### `system`: what your game needs from the PC

Say what each of your builds needs, so a player with an older PC is told why the game won't start
instead of seeing it close:

```json
"system": {
  "windows": { "version": "10", "graphics": { "d3d12": "12_0" } },
  "linux": { "glibc": "2.35", "graphics": { "vulkan": "1.3" } },
  "macos": { "version": "13", "graphics": { "metal": "3" } }
}
```

- One part for each system you ship a build for. A part or a key you leave out is no known need.
- `version`: the oldest Windows (`"10"`, `"11"`, or a build like `"10.0.19041"`) or macOS (`"13"`,
  `"14.4"`).
- `glibc`, for Linux: the oldest glibc your build runs with. That's the glibc of the system you
  built it on, so build on an old one (see [Releases that install cleanly](#releases-that-install-cleanly)).
- `graphics`: the API you draw with (`vulkan`, `opengl`, `d3d12`, `d3d11`, `d3d9` or `metal`) and
  its oldest version.

The game's page shows these in its System Requirements table (below): the build's `version` (or
`glibc`) in the Operating System row and each `graphics` API in the Graphics Card row, in the
Minimum column. The Your PC column puts a mark before the player's own value: a tick when the PC has
it, a cross when it's below the minimum, a warning triangle when only something recommended is
missing, and a question mark when the launcher can't tell. A small line under the value says what
was checked ("Meets Vulkan 1.3", "Needs Vulkan 1.3").
The launcher checks the system's version and glibc, and for Vulkan that a driver is there and, on
Windows, that its version is new enough: `"graphics": { "vulkan": "1.3" }` gets a cross on a PC whose
driver has Vulkan 1.2. Where the version can't be read (on Linux, for one), a Vulkan driver being
there is enough for the tick. Other APIs, like a Direct3D feature level, can't be checked and get the
question mark.
When the system is older, the player is also told when they press Play. The game still starts,
since the PC may manage anyway. A Windows build played through Proton on Linux is checked against
nothing: its Windows version means nothing there.

The page names them as players know them: `"10.0.19041"` shows as "Windows 10 2004" (a build the
launcher doesn't know as "Windows 10 (build 19041)"), and `"d3d11": "11_0"` as "Direct3D 11".

The card shows only what your `recomplauncher.json` says: drivers, runtimes or build tools your
game needs belong in your README or your setup steps.

#### System requirements: a minimum and a recommended PC

Give a minimum and a recommended PC, and the game's page shows them as **System Requirements**,
before and after install, on the desktop and in Big Picture mode, with the player's own system,
processor, graphics card, memory and free space beside them:

![System requirements on a game's page](images/system-requirements.png)

- `minimum` and `recommended` each take `os`, `cpu`, `gpu`, `ram` and `storage`, all optional.
  `notes` beside them is for anything else, for every system.
- Every value is plain text, shown exactly as you write it with its line breaks: no HTML or
  Markdown. Give sizes with their unit (`"8 GB"`). A value is cut with an ellipsis past about 200
  characters, and `notes` past about 600.
- The page labels `os`, `cpu`, `gpu`, `ram` and `storage` in the player's language. Any other key
  is shown with its own name as the label (`"vram": "2 GB"` shows as "vram").
- `minimum` and `recommended` count for every system. `windows`, `linux` and `macos` can each have
  their own, which replaces the shared one key by key. A player sees only the lines for the
  system their build is for (on Linux with the Windows build through Proton, the Windows lines),
  or the shared ones when that system has none of its own: a player on Windows never sees what
  you wrote for macOS.
- Nothing here stops an install or Play. The launcher keeps no list of graphics cards or processors,
  so name the ones you know work and the player compares them with their own. What it checks are the
  `version`, `glibc` and `graphics` above, `cpu_features`, and a `ram` that is one plain amount. The
  rest of the text is only shown.
- **Give `ram` as one plain amount in GB and it's checked**: `"8 GB"`, `"16 GB RAM"` or `"8 GB of
  memory"` gets a tick when the player's PC has that much. A PC often reports a bit less than it was
  sold with, and still passes. A text that says more (`"8 GB (16 GB with integrated graphics)"`,
  `"Tested with 8 GB"`) is shown as written with no mark, so put the extra in `notes`. `storage` isn't
  checked: the player compares it with their free space.
- `cpu_features` in a level lists instruction sets the processor needs; only `"avx2"` for now.
  It shows in the Processor row under that level, and is checked against the player's processor
  (a question mark on one that isn't x86-64). Free text can't be
  checked, so give it here as well as in `cpu`: `"cpu_features": ["avx2"]`.
- **Need another check?** If your game needs something the launcher could check simply on the
  player's PC (another instruction set like SSE4.2 or AVX-512, a minimum Vulkan or OpenGL version,
  and the like), [open an issue](https://github.com/elripalda/RecompLauncher/issues) and say what
  and why. When it's a plain yes/no the launcher can read reliably and other recomps would use it
  too, we add it for everyone, as `cpu_features` and `graphics` are today.
- Copy what your README says. Leave out a line you have nothing to say about. Where you give
  a line for one level but not the other, the other shows a dash ("not stated"): the page never
  guesses it or copies it across. With no `minimum`,
  `recommended` or `notes`, the table has only the checked rows (a `version` and `graphics`
  give Operating System and Graphics Card), or there's no card when there's nothing for the
  player's system.

A minimum only:

```json
"system": {
  "windows": { "version": "10.0.18363", "graphics": { "d3d12": "12_0", "vulkan": "1.2" } },
  "linux": { "glibc": "2.35", "graphics": { "vulkan": "1.2" } },
  "minimum": {
    "os": "Windows 10 (version 1909), or a modern Linux distro such as Ubuntu 22.04 LTS",
    "cpu": "Intel Core 2nd generation (Sandy Bridge) or AMD FX series (Bulldozer), with AVX",
    "gpu": "NVIDIA GeForce GT 630, AMD Radeon HD 7750 or Intel HD Graphics 510",
    "ram": "8 GB",
    "storage": "10 GB with the DLC\n6 GB without"
  },
  "notes": "Using outdated Intel drivers may cause crashes. Get the latest drivers from Intel's website."
}
```

A minimum and a recommended PC:

```json
"system": {
  "windows": { "version": "10", "graphics": { "d3d12": "12_0" } },
  "minimum": {
    "os": "Windows 10 or 11, 64-bit",
    "gpu": "A graphics card with Direct3D 12"
  },
  "recommended": {
    "cpu": "AMD Ryzen 5 5600X",
    "cpu_features": ["avx2"],
    "gpu": "AMD Radeon RX 6700 XT",
    "ram": "32 GB",
    "vram": "12 GB"
  },
  "notes": "Developed and tested on the recommended PC. Other PCs should work."
}
```

A Mac of its own: the shared minimum counts for Windows and Linux, and the Mac replaces three of
its lines and keeps `ram` and `storage`:

```json
"system": {
  "windows": { "version": "10", "graphics": { "vulkan": "1.3" } },
  "linux": { "glibc": "2.35", "graphics": { "vulkan": "1.3" } },
  "macos": {
    "version": "15",
    "minimum": {
      "os": "macOS 15 or newer",
      "cpu": "Any Apple Silicon Mac (M1 or newer)",
      "gpu": "The chip's own"
    }
  },
  "minimum": {
    "os": "Windows 10 or 11 64-bit, or 64-bit Linux from 2022 or newer",
    "cpu": "Intel 4th gen (Haswell) or AMD Ryzen, with AVX2 and FMA",
    "gpu": "NVIDIA GTX 900 series, AMD Radeon RX 400 series or Intel Iris Xe, with Vulkan 1.3",
    "ram": "8 GB",
    "storage": "12 GB"
  },
  "recommended": { "ram": "16 GB" }
}
```

## Settings: in the launcher

### `config`: your settings files

Each entry is a file the launcher may edit before every start.

- `id`: a name settings use to point at it. Defaults to `"main"`.
- `format`: `"toml"`, `"ini"` or `"json"`. TOML and INI are edited line by line, so comments,
  order and keys the launcher doesn't know about stay as they are. New keys copy your file's
  style (`key=value` or `key = value`); a new INI file gets `key=value`, a new TOML file
  `key = value`.
- `file`: where it is (see Paths).
- `game_path`: the key that holds the path to the player's copy. Written on every start.
- `ensure`: keys set only when they're missing or empty.
- `always`: keys set on every start. Keep this to what your recomp needs to run from the
  launcher.
- `new`: keys set only when the file doesn't exist yet. These are your defaults.

Values are written exactly as given, so TOML strings keep their quotes: `"\"xenos\""`. A value for
an INI file can't have a line break: it's left out.

**A key more than once.** Some games read an INI key once for each line that has it, like a button
with a key and a controller input. In `new`, give a list and each entry gets its own line. Only for
INI files, and for RecompLauncher 0.95 Beta 4 and later: an older launcher can't read a file with a
list there, and sets the game up without it.

```json
"new": { "Pad1/Up": ["Keyboard/Up", "SDL-0/DPadUp"] }
```

A value can name a file the player picked, by its input's id:

```json
"config": [{ "format": "json", "file": [{ "path": "{install}/config.json" }], "always": { "Paths/dlc": "{input:dlc}" } }]
```

While the player hasn't picked that file, the key isn't written. A key in `always` is taken out again
when they clear their pick.

### `settings`: what the player can change

Each setting is a row with a list of choices. On a controller, left and right move through them.

```json
{
  "id": "resolution",
  "label": "Resolution",
  "help": "What the game draws at. 720p is the console's own.",
  "choices": [
    { "label": "720p", "set": { "resolution_scale": "1" } },
    { "label": "1440p", "set": { "resolution_scale": "2" } }
  ],
  "defaults": { "resolution_scale": "1" }
}
```

- **Settings in a file.** A choice's `set` lists the keys it writes, in the file named by `in`
  (default `"main"`). The launcher shows the first choice whose keys all match the file. Keys
  the file doesn't have yet are read from `defaults`, so put your game's own defaults there.
- **Settings on the command line.** Set `"in": "args"` and give each choice `args` instead of
  `set`. The launcher remembers the pick and adds those arguments on Play. An empty `args` makes
  a good first choice, labelled "Game's option" or similar.
- **Settings that only apply sometimes.** `when` greys a setting out unless the keys it lists
  match. FIFA's Window size has `"when": { "fullscreen": "false" }`.

**Groups.** Give settings a `group` and a small heading shows where the group changes. Settings
keep the order you list them in.

```json
{ "id": "invert", "label": "Invert Camera", "group": "Controls", "choices": [ ... ] }
```

**Advanced options.** `"advanced": true` hides a setting until the player presses Show Advanced
Options, at the bottom of the list (the launcher remembers it per game). To hide a whole group,
list it next to `settings`. Hidden settings keep their values and are still written.

```json
"groups": [ { "id": "Advanced", "advanced": true } ]
```

**Sliders.** For a number, use `slider` instead of `choices`. Its `key` is read and written like
`set` keys (`Section/Key` works too), and `format` says how the number is written (printf style,
`"%g"` when you leave it out). A value off the step, like 1.37 set in the game's own menu, shows
as it is and stays until the player moves the slider. Left and right move one step.

```json
{
  "id": "sens", "label": "Mouse Sensitivity", "group": "Controls",
  "slider": { "key": "mouse_sensitivity", "min": 0.1, "max": 5, "step": 0.05, "format": "%.2f" },
  "defaults": { "mouse_sensitivity": "1.0" }
}
```

On the command line, use `"in": "args"` with `args` and `{value}` where the number goes:
`"args": ["--sens", "{value}"]`. It's passed once the player has moved the slider.

**Key bindings.** For controls kept one action per line (`key.cross=Space`), use `bindings`. Each
action's `key` is read and written like `set` keys. The game page lists the actions with their
keys as chips: the player presses a chip (or + for another key, up to `max`, 2 by default) and
then the key, mouse button or wheel. Several keys on one action are joined with `separator`.
Only actions the player changes are written, and Reset to Default puts back your `defaults`.

```json
{
  "id": "keys", "label": "Keyboard & Mouse", "group": "Controls",
  "bindings": {
    "separator": "|", "max": 2,
    "actions": [
      { "label": "Cross", "key": "key.cross" },
      { "label": "Options", "key": "key.options" }
    ]
  },
  "defaults": { "key.cross": "Space", "key.options": "Escape|Return" }
}
```

Keys are written as letters, digits, F1 to F12, Space, Return, Escape, Tab, Backspace, Shift,
Ctrl, Alt, Up, Down, Left, Right, Mouse Left, Mouse Right, Mouse Middle, Mouse 4, Mouse 5, Wheel
Up and Wheel Down. When your file already uses another name for one of them (Enter for Return),
that one is kept. To choose your own, add `"names": { "Return": "Enter" }`. `"pad": true` on an
action lets it take a controller button too (A, B, X, Y or Cross, Circle, Square, Triangle, LB,
RB, LT, RT, Start, Back, the sticks and the D-pad).

When the game closes, the launcher reads its settings again, so changes made in the game's own
menu show on its page. A value that isn't one of a setting's choices shows as it is.

Keep labels short and help text to a sentence. Say what it does for the player, not what the
key is called.

### Upscalers and DLSS

If your recomp has DLSS, FSR, XeSS or frame generation, expose it as a setting like any other.
These need data from inside the game for every frame (motion vectors, depth), so the launcher
can't add them from outside. It can give players one clear place to turn them on.

```json
{
  "id": "upscaler",
  "label": "Upscaling",
  "help": "DLSS needs an NVIDIA RTX card. FSR works on any card.",
  "choices": [
    { "label": "Off", "set": { "upscaler": "\"none\"" } },
    { "label": "FSR", "set": { "upscaler": "\"fsr\"" } },
    { "label": "DLSS", "set": { "upscaler": "\"dlss\"" } }
  ],
  "defaults": { "upscaler": "\"none\"" }
}
```

DLSS comes from NVIDIA's SDK, through Streamline or NGX directly. It isn't open source, so most
recomps can't ship it. The setting above only turns it on: to get the SDK to the player, see
**Vendor SDKs the build needs** under `prepare`.

### Looks

Players can pick a look for any game on Windows: Sharp, Vivid, Film, CRT or Studio monitor. They
run on ReShade, which the launcher downloads from reshade.me the first time. When the game starts
with a look, the launcher puts ReShade next to your executable as `dxgi.dll` (or adds it as a
Vulkan layer for that one process) and takes it away again when the game closes. ReShade's own
settings and log stay in the launcher's folder. Your release isn't changed.

You don't need to do anything for this. The launcher works out the graphics API from your
executable. Add `looks` only if one of these is true:

```json
"looks": {
  "graphics_key": "graphics_api",
  "in": "main"
}
```

- Your recomp can draw with more than one API and the player picks it in your settings file. Name
  that key in `graphics_key`. Values containing `vulkan`, `d3d12`, `d3d11`, `d3d9` or `opengl` are
  understood.
- It always uses one API the launcher might not spot, such as OpenGL through a library that's
  loaded at run time. Set `"graphics": "opengl"`.
- The CRT looks use the console's usual line count (240 for the Nintendo 64, 480 for the PlayStation
  2). If your game ran at a different one, set `"lines"`.
- Your recomp has its own filters, or ReShade doesn't work with it. Set `"allowed": false` and a
  `"reason"` to show the player.

The looks are made for ordinary (SDR) pictures. When a game outputs HDR they leave the picture
alone.

### `mods`

Names the mod stores your game has a page on. Its page in the launcher then gets a Mods tab: it
lists the most popular mods, installs them with a click and takes them out again. Thunderstore and
GameBanana are supported, and you can name one or both in `stores`. The lists come from
RecompLauncher's Thunderstore and GameBanana plugins, which players get in Settings > Plugins >
Get Plugins; without a store's plugin, the Mods tab says so and links there. On Android the Mods
tab shows only the mods already installed, with nothing to browse and no link to a store.

```json
"mods": {
  "stores": { "thunderstore": "your-community", "gamebanana": 12345 },
  "loader": "nrm",
  "data": "YourRecomp"
}
```

- `stores`: each store your game has a page on, by its name. The launcher skips names it doesn't
  know.
  - `thunderstore`: your community on thunderstore.io. It's for games that read `.nrm` mods.
  - `gamebanana`: your game's id from its GameBanana address. It needs `loader`.
- `loader`: how your game reads mods, and where they go:
  - `nrm`: `.nrm` files in the `mods` folder of your data folder, which `data` names (in
    `AppData\Local` on Windows, `~/.config` on Linux), or in the game's own `mods` folder when
    `portable.txt` is next to it.
  - `otr`: `.otr` and `.o2r` files in a `mods` folder next to your executable.
  - `hmm`: Hedge Mod Manager mods with a `mod.ini`, in a `mods` folder next to your executable.
    They're switched on in `ModsDB.ini`, and `user` names your folder in `AppData\Roaming` that holds
    `cpkredir.ini`.
  - `folder`: mods that are plain files (replacement files, texture packs, patches). Each mod goes
    in a folder of its own in the folder `folders.mods` names, and your game reads each folder
    there as one mod. It needs `folders.mods`, with a folder that has no `if`. A mod that comes
    wrapped in a single folder goes in without that wrapper, and an update keeps the mod's folder
    name.

```json
"folders": { "mods": [{ "path": "{data}/mods" }] },
"mods": { "stores": { "gamebanana": 12961 }, "loader": "folder" }
```

Do mods for your game come packed in other ways, with your game's folders one or two levels down,
or with screenshots beside them? With `folder`, list in `starts_with` the file or folder names a
mod's files start with (1 to 16 plain names, no slashes; any case matches). In each download the
launcher finds the shallowest folder that holds one of them, and that folder's contents become the
mod: a download packed as `DiRT 3/cars/...` with `Screenshots/` beside it goes in as `cars/...`, and
one that's just `cars/...` keeps its `cars` folder. A mod with none of the names, or with them in two
folders at the same depth (two versions of the mod), isn't installed, and the player is told to ask
the mod's author or you. A list the launcher can't read counts as left out; the developer tools say
what's wrong with it.

```json
"mods": { "stores": { "gamebanana": 5199 }, "loader": "folder", "starts_with": ["cars"] }
```

Does your game keep mods somewhere else? Name that folder in `folders.mods`, and the launcher puts
them there for every loader. `nrm` then needs no `data`, unless every folder you name has an `if`:

```json
"folders": { "mods": [{ "path": "{data}/mods" }] },
"mods": { "stores": { "gamebanana": 12345 }, "loader": "nrm" }
```

Without a store in `stores` there's no Mods tab. A mods folder can still have its own button: see the
next section. When a release of yours drops a store, players can still take out the mods they
installed from it.

Only files that passed GameBanana's virus scan, and come as a zip, 7z or rar, can be installed from
the launcher. For the rest, the player gets a link to the mod's page.

### `folders`, `actions` and `exit_codes`

- `folders`: named places the launcher can open or clear. When your game crashes, the newest
  `.log` in `logs` (or in your game's folder) is shown and goes with the report the player can
  send.
- `actions`: buttons under the settings. `open` opens one of your folders. `clear` empties one,
  written as a folder name and a subfolder (`"saves/cache"`). The launcher asks first.
- **A mods folder gets a button.** When your game keeps mods in a folder of its own
  (`folders.mods`, like `{data}/mods`), add an `actions` button that opens it:
  `{"id": "mods", "label": "Open Mods Folder", "open": "mods"}`. The launcher shows that folder
  only through this button, or through the Mods tab for a Thunderstore or GameBanana source.
  Without it, players don't know where mods go. That matters most when your game reads its data
  from `{data}`: the folder next to the exe isn't the one it reads.
- `exit_codes`: when your game exits with one of these, the player sees your message instead of
  a crash report. `"ok"` instead of a message: that's how your game closes when it's quit
  normally, so it isn't shown as a crash. On Linux and Mac, a game a signal ended has the code a
  shell gives it, 128 and the signal's number (`"139"` for a segmentation fault). A code over 255
  or below 0 arrives whole only on Windows: Linux and Mac keep its last 8 bits, also for a Windows
  game played through Proton, so `252968961` comes in as `1` and `-1` as `255`. For codes players
  should have explained there too, use 1 to 125, and give each its own. Leave out at least 3, 5
  and 9: a Windows game that crashes can come in as one of them (an access violation,
  `0xC0000005`, as `5`).

```json
"exit_codes": { "20": "It couldn't find your copy of the game. Pick it again on the game's page.", "1": "ok" }
```

### `handles_discord_presence`: your own Discord status

RecompLauncher shows the game being played on Discord, for players who have Discord Status on. When
your game sets a Discord status itself, on every system you release it for, say so. The launcher
then shows none of its own while your game runs. Without this, players can see two:

```json
"handles_discord_presence": true
```

- The launcher's status comes back when your game closes.
- In a release with several games (`games`), it counts for all of them.
- It holds with Easy Setup skipped too, and on Windows for a game started outside the launcher.
- A Windows build played through Proton or Wine can't normally reach Discord, so the launcher's
  status shows there.
- It's for every game with a Discord status of its own, on or off by default. While it's off in your
  game, Discord shows nothing for it. Leave this out if your game has no Discord status.

## Preparation and verification

### `prepare`: your own setup step

If your own launcher does work before the first start, like pulling fonts or menu art from the
disc or building a cache, give the launcher a way to run it without a window:

```json
"prepare": {
  "program": ["yourgame.exe"],
  "args": ["--prepare", "--game", "{input:game}"],
  "label": "Menu art and fonts from your disc"
}
```

It runs on the setup screen as "Building the game", after the copy is checked and before the
settings are written. It runs again whenever the player changes their copy. Its `program` is
picked as in [`start`](#start): the first one made for the player's system.

- The step runs with no window and never asks anything or waits for input: everything it needs
  comes from its arguments and environment.
- It starts in its program's own folder, not at the top of your release (your game does too). So
  for a `program` in a subfolder, write a path to another file of your release with `{install}`:

  ```json
  "prepare": {
    "program": ["tools/python/python.exe"],
    "args": ["{install}/tools/setup.py", "--game", "{input:game}"]
  }
  ```

  With `"tools/setup.py"`, Python would look in `tools/python/tools` and stop with code 2.
- Print lines like `progress 0.4 Unpacking menu art` as you go. The number is from 0 to 1 and the
  text after it shows under the step.
- Print progress lines and errors in UTF-8. The launcher reads what your step prints as UTF-8.
- There's no time limit: a full build on a Steam Deck can take hours. A step that prints nothing at
  all for an hour is taken as stuck and stopped, so print a line now and then on long work. Once
  your step has handed off (below), the hour no longer counts: what it left running is waited for
  as long as it prints or uses the CPU.
- Exit with 0 when it worked. Anything else shows as a failed setup: the player sees "Its setup
  step stopped with code N.", the last 10 lines your step printed (stdout and stderr, `progress`
  lines and colour codes left out) and two buttons: Copy puts those lines with the game, its
  version and the player's OS on the clipboard, for them to paste to you, and Open Full Log opens
  everything it printed on that run. Players read the short log first, so print the reason last,
  in words a player can act on, rather than ending on the tail of a long hint:

  ```sh
  echo "Missing: the Vulkan SDK and the .NET 10 SDK."
  echo "Install them, then press Set Up again: https://example.com/dkb-recomp#linux"
  exit 1
  ```
- **A file the player picked that's wrong:** print `wrong-input <id> <reason>` (the input's id,
  then why, in plain words) and exit with a code other than 0. Easy Setup goes back to that row,
  marks it wrong with your reason, keeps the other picks and lets the player choose again; without
  the line, the failure shows as above. The refused file leaves the row, so setup waits until the
  player chooses another (or removes it, for an optional input). Checking what you're given is your job: the launcher
  passes most files as they are (an input with role `other` always), so refuse a wrong one this
  way rather than failing later on.

  ```sh
  echo "wrong-input firmware No .nca files in that folder. Choose the folder you dumped from your Switch."
  exit 1
  ```
- **A step may hand off.** Your step can start the build in another program and exit with 0
  before that program is done, like a setup window that starts its builder and closes. When
  something the step started still runs and the files of `done` haven't all been written again
  on this run (the last build's files, still there before an update's build, don't count), the
  launcher keeps waiting, with "Still building…" and the last line printed under the step, for as
  long as what's left prints a line or uses the CPU at least once every 10 minutes. The game is
  set up once every file of `done` is written again, even if a helper of yours keeps running. A
  step that finds the game already built and prints `progress 1 Already built` isn't waited for.
  If what it started ends, or does nothing for 10 minutes, first, the player sees "Its setup
  step's program finished, but the files it was building never appeared." with the last lines it
  printed. Cancel ends everything the step started. Without `done` the launcher can't tell when
  the build is over, so the step counts as finished as soon as its own program exits: list `done`
  if you hand off.
- Write what you make to `{data}` (pass it in `args`, or read `RECOMPLAUNCHER_DATA`), and have your
  own launcher use the same place when it's given that path, so both stay in step.
- It gets `RECOMPLAUNCHER=1`, `RECOMPLAUNCHER_VERSION` and `RECOMPLAUNCHER_DATA`, like the game.
  `env` adds your own, like `start.env`:

  ```json
  "prepare": {
    "program": ["MyRecomp.exe"],
    "args": ["--prepare", "--game", "{input:game}"],
    "env": { "MYRECOMP_CACHE": "{data}/cache" }
  }
  ```
- `TMPDIR`, `TEMP` and `TMP` point to `{install}/.recomplauncher-tmp`, a folder the launcher makes
  empty for each run, on the game's drive, and takes away when the step ends, however it ends
  (when something it started still runs, the folder stays for it until the next run). Put only
  scratch files there. The game itself, when Play starts it, gets the system's own temp folder.
- The step starts only with at least 1 GB free on the game's drive; otherwise the player is asked
  to free some up first.
- On Linux and the Steam Deck, a Windows program (`.exe`, `.bat`) runs through the same Proton the
  game plays with, so a Windows-only release can be set up there too. The paths it gets for the
  player's files (`{input:game}`, `{input:...}`, `RECOMPLAUNCHER_DATA`, the temp folder) are Windows paths
  (`Z:\home\...`).
- On Windows, if what you print says a path was too long (a `PathTooLongException`, "The filename
  or extension is too long"), the player is told to use a library folder with a shorter path or to
  turn on Windows' long paths setting. The launcher never changes that setting.
- A run for new options only (the player turned one on after setting up) should reuse what the
  last run made, not start again from the disc.
- **Built from the player's copy?** Keep everything the game needs in your folder, so it plays
  without the copy, and list what the build leaves in `done`. To build again later without the
  copy, see `keeps_copy` below.
- **Every new release builds again.** When a player installs a new release of your game (or goes
  back to an older one), the step runs again before it plays: you have nothing to bump. The game's
  page keeps its Play button. The next Play says "Starting…" and runs your step (from what the step
  kept, with `keeps_copy`, or from the player's files) without asking anything. When there's
  nothing to build and your step says so within a few seconds, the game starts and the player saw no
  window. When it's a real build, a window with its progress opens by itself, with Cancel and
  Minimize, and the game starts when it's done.
  An option the update added (`prepare.options`) is asked about first, and a step that fails opens
  the window with your reason.
  How the launcher tells a check from a build: a check stays on one number, like
  `progress 0.01 Checking your copy`, and then says `progress 1 Already built`. Once your step has
  printed two different numbers between 0 and 1, it counts as building, and the window opens. So
  don't move the number while you only check, and move it as soon as you build. The window never
  opens in the first second, so a build that's done by then shows none. It always opens after 5
  seconds, also for a check that takes that long. It opens after the first second too when the
  launcher reads the player's whole copy first, or when another game's build has to finish.
  Players can turn on Build Again After Updates in the game's Manage tab to
  have it built in the background right after the update downloads. Build All Games Again After
  Updates in Settings does that for every game Easy Setup sets up, except the ones turned off in
  their Manage tab. With Update All Games Automatically on too, a big build can start by itself while
  the player is doing something else, and Settings says so at the switch. Both are off at first.
  Reinstalling the same release doesn't build again.
- **Every new release runs your setup step again**, so make it check before it builds. Keep a build
  version of your own (your recompiler's version, or a number you bump when what the build makes
  changes). If the game in your folder has the same build version, built from the same copy and
  options, print `progress 1 Already built` and exit with 0. Write that version only once the build
  has finished, and remove it before you start writing, so a build that was cut short never looks
  finished.
- **Don't tag a release for changes players don't get**, like docs, the README or CI. Each release
  is a download for every player and a new run of your setup step.
- To build into the game's folder instead of `{data}`, pass it to your setup step
  (`"args": ["--cli", "--prepare", "--game={input:game}", "--out", "{install}/YourGame"]`) and have the
  same program start the game from there (`"start": {"program": ["YourGame.exe"], "args": ["--play", "{install}/YourGame"]}`,
  and `folders.game`).
  When that folder is gone, Play builds the game again, as it does for a folder under `{data}`.
- `"done"` (optional): the files the step leaves when it has finished, like
  `["{data}/build/prepared.bin"]`. When they're all there, the game plays without asking
  for the copy (unless `start` uses `{input:game}`), and a game brought into the launcher with
  its build counts as set up. If one goes missing, the player is asked to set up again. List one your build always
  leaves, like `["{install}/YourGame/game.pak"]`.
- `"keeps_copy": true` (optional): your step keeps what it needs from the copy in your build folder
  (its `folders.game`: of a list, the first entry whose `if` exists) and can run again from there without it, like an update that rebuilds
  from what the first build unpacked. Then a player who deleted their copy to save space isn't
  asked for it again: when a new release is installed, or a file of `done` is missing, Play builds
  the game again from what you kept, and Easy Setup runs the step the same way when no copy is picked.
  Free Up Space on the game's page offers to delete only the copies of the game the player picked (roles `game`,
  `disc`, `update` and `dlc`): a `key` or `other` file stays picked, and your step still gets it. A folder is
  offered only when its `check` proves it's your game, so nobody's Downloads goes to the trash: an ID the
  launcher can read there (`ids`), `nup_build_id`, or `file`. A `file` every game of the console has, like
  `default.xex`, is proof only when no `ids` are listed. The
  launcher leaves out every argument (and `prepare.env` value) with `{input:game}` in it, so write the copy as one argument
  (`--game={input:game}`, not `"--game", "{input:game}"`); option args (`--fetch-ngx-sdk`) are still added. List
  `done` too, so the launcher can tell when the build is finished. When your build folder is gone,
  or the run fails, the player is asked for their copy and the game is built from that.
  Don't set it when the game keeps reading the player's folder (through links or a saved path), because Free
  Up Space would offer to delete that folder. If your step unpacks images but uses a folder in place, list only
  the unpacked folder as `folders.game`, and remove it once the game is built from a folder: the offer comes
  only while it exists.

  ```json
  "start": { "program": ["YourGame.exe"], "args": ["--play", "{install}/YourGame"] },
  "prepare": {
    "program": ["YourGame.exe"],
    "args": ["--cli", "--prepare", "--game={input:game}", "--out", "{install}/YourGame"],
    "done": ["{install}/YourGame/game.pak"],
    "keeps_copy": true
  },
  "folders": { "game": [{ "path": "{install}/YourGame" }] }
  ```

**A second file from the player.** When your step needs more than the copy, like an official patch
or an update, ask for it as a named input and pass it with `{input:<id>}`, next to `{input:game}`. The
setup screen asks for both. Don't download it in the step: players bring their own files.

```json
"inputs": [
  { "id": "patch", "label": "The official 2.0 patch (patch20.zip)", "role": "update",
    "formats": [{ "type": "file", "extensions": ["zip"] }] }
],
"prepare": { "program": ["yourgame.exe"], "args": ["--prepare", "--game", "{input:game}", "--patch", "{input:patch}"] }
```

[SETUP-INPUTS.md](SETUP-INPUTS.md) has the rest: several discs, optional DLC, and `{input:<id>}` in
`start.args` and `start.env` too.

#### `prepare.options`: ticks on the setup screen

Ticks are for two things: a vendor's SDK, and [big optional extras](#big-optional-extras).

Some builds need a vendor's SDK at build time, like NVIDIA's DLSS SDK: it's not open source, you
can't ship it, and the shared `nvidia.dlss` input (a file the game loads) isn't enough because the
renderer is compiled with it. Give `prepare` an option. The setup screen shows it as a tick, and
when it's on its `args` are added after the step's own:

```json
"prepare": {
  "program": ["Longshot.exe"],
  "args": ["--cli", "--prepare", "--game", "{input:game}"],
  "options": [
    {
      "id": "dlss",
      "label": "NVIDIA DLSS and frame generation",
      "note": "Downloads NVIDIA's DLSS SDK during the build.",
      "gpu": "nvidia",
      "os": ["windows", "linux"],
      "args": ["--fetch-ngx-sdk", "--accept-nvidia-license"],
      "license": { "name": "NVIDIA RTX SDKs license", "url": "https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt" }
    }
  ]
}
```

- `id` (a-z, 0-9, `_`), `label` and `args` are required. `note` is a line under the label.
- `os` (`windows`, `linux`, `macos`) and `gpu` (`nvidia`, meaning an RTX card, or `amd`) decide who
  sees it. Leave them out to show it everywhere.
- With a `license` (a `name` and an `https` `url`) the tick starts off, and ticking it is the
  player accepting it. Your args are what pass that on, like `--accept-nvidia-license`: never accept
  for the player yourself. Without one it starts on, or as `default` says.
- `"required": true` is for something the build can't run without. The setup screen's buttons
  stay off, with a line saying why, until it's ticked, and the launcher refuses to start the step
  without it. Only the PCs it's shown on count: an option `os` or `gpu` hides is never required
  there. With a `license` it still starts off: only the player accepts it. Keep your setup step's
  own check too (exit with a code and say why), for a player who runs it by hand:

  ```json
  "options": [
    {
      "id": "vs_build_tools",
      "label": "Microsoft Visual Studio Build Tools",
      "note": "Needed to build the game on your PC: installed if this PC doesn't have them.",
      "os": ["windows"],
      "required": true,
      "args": ["--accept-vs-license"],
      "license": { "name": "Microsoft Visual Studio license terms", "url": "https://visualstudio.microsoft.com/license-terms/" }
    }
  ]
  ```
- Your setup step gets these args added to its own, with the step's usual environment. Where to put
  the SDK and its runtime files: [Vendor SDKs the build needs](#vendor-sdks-the-build-needs).
- Print `progress` lines for the download too. If it fails, exit with a code other than 0 and
  print the reason last: the player sees "Its setup step stopped with code N." and the last 10
  lines your step printed.
- An option you add in a later release reaches players who already set the game up: Set Up
  Again, beside Play, gets a New mark, and the next time they press Play they're asked once to turn
  it on (the setup runs again with the copy they set up with) or play as it is. Their answer is
  kept, so make the step cheap to run again: reuse what the last run made.

##### Big optional extras

An extra that doesn't fit in your release, like an HD texture pack, can be a tick too. Never the game
itself: it must be complete without the extra.

```json
"options": [
  {
    "id": "hd_textures",
    "label": "HD textures",
    "note": "4.1 GB to download, 5.4 GB on the drive.",
    "default": false,
    "args": ["--fetch-hd-textures"]
  }
]
```

- Set `"default": false`: without it (and without a `license`) the tick starts on. Put the size in
  the `note`.
- Finish the game first, then download, so a failed download doesn't leave the game unbuilt. If it
  fails, exit with a code other than 0 and print the reason last: say that the game is built, and
  that the player can try again, or turn the extra off and set up again. Until a run exits with 0,
  Play doesn't start the game: it runs your step again.
- Name the version and its checksums in your release, not "latest", so what players get changes only
  with a release of yours.
- Keep it, and a download cut short, under `{data}`, so updates leave it alone and it goes on where
  it stopped. The step's temp folder is emptied after every run.
- The step runs again after every update: when the version your release names is already in place,
  don't download anything or go online.
- With the tick off, remove what your step downloaded, and nothing the player put there.
- Check for room yourself: the launcher only makes sure of 1 GB. Print `progress` lines all the
  time: a step that prints nothing for an hour is stopped.

#### Vendor SDKs the build needs

Some features can't be built without a vendor's SDK, like NVIDIA's DLSS (NGX). You can't ship it,
and the launcher can't add it from outside. Have your setup step fetch it on the player's PC, after
the player agrees to the vendor's license:

1. Give your program a flag that downloads the SDK from the vendor, and a second flag that says
   the license was accepted. Without the second, it downloads nothing and stops.
2. Add a `prepare.options` tick, as above, with both flags in `args`, a `license`, and `gpu`
   (`nvidia` for DLSS). Ticking it is the player accepting the license.
3. Download the SDK to the step's temp folder (`TEMP`, `TMP`, `TMPDIR`), which is emptied after
   every run, or to `{data}/cache` to reuse it on the next one. The step gets
   `RECOMPLAUNCHER_DATA` and whatever you set in `prepare.env`, and nothing else of yours: a
   variable from your own setup can't be required. Check it by running the step exactly as the
   launcher does, with the arguments above and that environment.
4. Put the vendor's runtime files where the game looks for them, never in your release. For
   DLSS, that is `nvngx_dlss.dll`, and `nvngx_dlssg.dll` for frame generation, in an `ngx` folder
   in the game's folder.
5. With the tick off, the build must be the one you ship today.
6. Print `progress` lines while it downloads. If it fails, exit with a code other than 0 and
   print the reason last: the player sees "Its setup step stopped with code N." and the last
   10 lines your step printed.

### `dumps`: known good copies

```json
{
  "id": "game",
  "label": "Your Xbox 360 disc image (.iso).",
  "formats": [{ "type": "file" }],
  "check": { "xdvdfs": "default.xex" },
  "dumps": [
    { "name": "USA", "size": 7838695424, "crc32": "1a2b3c4d" },
    { "name": "Europe", "size": 7838695424, "crc32": "5e6f7a8b" }
  ]
}
```

Only a file with `dumps` is read whole on setup: the launcher compares its CRC32 and shows
"Matches the verified USA disc". Any other file is checked by its `check` only, so a 20 GB
package isn't read just to set it up. Take the values from Redump. A copy that doesn't match still works; the player just doesn't get the badge.

A `.cue`, `.gdi` or `.m3u` copy is read through its data tracks, in disc order, not as the sheet
file: the size is their total and the CRC32 is of their bytes one after the other. What you enter
depends on how the copy is kept:

- **One `.bin` per track:** audio tracks aren't part of it. On a disc with one data track (most
  PlayStation discs), enter Redump's values for that track. Redump lists each track by itself, so
  for a disc with several data tracks (Dreamcast), join them in disc order and take the size and
  CRC32 of the result.
- **Data and music in one `.bin`:** the whole `.bin` counts, music included, so Redump's values for
  the data track never match it. Give such a copy an entry of its own, with the size and CRC32 of
  the whole `.bin`. To get them, join all of Redump's tracks in disc order, music too.

A sheet whose tracks aren't beside it can't be read whole, so it can't be matched.

Here the first entry is for a copy with one `.bin` per track, and the second for the same disc in
one `.bin`:

```json
{
  "id": "game",
  "label": "Your dump of the USA release: pick the .cue file, with its .bin tracks beside it.",
  "formats": [{ "type": "file" }],
  "check": { "iso9660": "SLUS_007.97" },
  "dumps": [
    { "name": "USA", "size": 516237312, "crc32": "d1c2e3f4" },
    { "name": "USA", "size": 729120000, "crc32": "a5b6c7d8" }
  ]
}
```

## Controllers and Big Picture mode

Big Picture mode is the launcher's full-screen view for a controller, the couch and the Steam Deck.
Players pick a game, set it up and press Play without touching a mouse, so the best thing your
recomp can do is carry on the same way.

- **Use SDL3 for input if you can.** SDL3's gamepad support knows hundreds of controllers (Xbox,
  DualSense and DualShock, Switch Pro, 8BitDo, the Steam Deck) and names their buttons the same
  way, with gyro, touchpads, rumble and lights where the pad has them. Recomps on SDL2 work fine;
  SDL3 is where controller support is going, and it's what we'll build further features on.
- **Be playable start to finish on a controller.** Menus, settings, the "pick your copy" step if
  you still have one, and quitting. A player in Big Picture mode may have no keyboard in reach.
- **Quit cleanly.** When your game closes, the launcher backs up the save straight away. A "Quit"
  in your menu means a controller player never needs a keyboard to get back to their library.
  The launcher's Close Game is the fallback: it ends your game and every program it started (a
  launcher window of yours, a start script, Proton). On Linux and macOS your game leads a process
  group of its own; on Windows it runs in a job.
- **Read `RECOMPLAUNCHER_MODE`.** Starting full screen in `bigpicture` and windowed in `desktop` is
  what most players expect.
- **Use `{pad}` or `RECOMPLAUNCHER_PAD`** to default your button prompts to the player's
  controller.
- **Leave background input to the player.** If your game reads controllers while it's not in
  front (SDL's `SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS`), keep it off by default: the launcher's own
  overlay uses the controller too.

## Make it run its best

Things that make a recomp feel finished in the launcher. None are required; each one shows.

- **Good defaults.** Start at the console's own look (resolution, frame rate, aspect) and let
  players go up from there in your settings. A first start that just works beats one that asks.
- **Settings the launcher can show.** Keep your options in a TOML, INI or JSON file and describe the
  ones players care about in `settings`: resolution, frame rate, anti-aliasing, V-Sync, window mode,
  upscaling. They show on the game's page and in Big Picture mode, with your help text.
- **High frame rates done right.** If you unlock the frame rate, say in the help text what it
  changes (some games tie physics or cutscenes to it) and keep the console's rate as an option.
- **Say where saves go** with `saves`, so backups and cloud saves pick up exactly the right files.
- **Write a log.** A `.log` in a `logs` folder (or next to your program) goes with the crash
  report a player sends, so you get it without asking. Under the launcher on Linux, next to your
  program is `{install}/usr/bin`, so put it under `RECOMPLAUNCHER_DATA` when it's set (see
  [Where your game writes](#where-your-game-writes)).
- **Explain your exit codes** with `exit_codes`. A clear "Your copy is the European release; this
  needs the USA one" saves you a bug report.
- **Support `portable.txt`.** If a `portable.txt` next to your program makes your recomp keep
  everything in its own folder, mod installs from the launcher follow it. Under the launcher on
  Linux that folder is `{install}/usr/bin`, so `RECOMPLAUNCHER_DATA` wins over portable mode
  when it's set (see [Where your game writes](#where-your-game-writes)). Mod installs from the
  launcher don't follow `RECOMPLAUNCHER_DATA` yet.
- **Check the copy, then trust it.** With `check` (and `dumps`), the launcher has already checked the
  player's copy before your program starts, so your own check can be quick.
- **Ship a `recomplauncher.json` in every release**, and keep it in step with your settings when
  you add or rename keys. The Developer tab (below) shows the problems before players do.

## Betas

Publish a test build as a GitHub pre-release. Players on your normal release never get it by
accident: the launcher always installs your latest full release. When you want players to try the
pre-release, tell us and we open it as a beta. It can be open to everyone, by request, or by
invite. Players join from the launcher or their account page, play it, and go back to your normal
release with one button. You can also name one release by its tag instead of "the newest
pre-release".

## Recomp Standards

What makes a recomp easy to play, wherever players get it from. Nothing here is required to be listed on RecompLauncher. These are the things players trip over most, and most of them are small changes.

### The basics

**Never ship game files.** No ROMs, disc images, extracted assets or keys. Players bring their own copy.

**Accept the formats people actually have.** Most backups are packaged files, not the extracted folders a recomp is often first written for. Support the standard packaged formats where they apply:

| Console | Accept |
| --- | --- |
| PS1 | CHD, BIN/CUE, ISO |
| PS2 | CHD, ISO |
| PSP | CHD, ISO, CSO |
| PS3 | a decrypted ISO, or the game folder (PS3_GAME) |
| PS4 | the dumped game folder (CUSA…), or a fake-signed PKG |
| PS5 | the dumped game folder (PPSA…) |
| PS Vita | a decrypted dump: VPK or the game folder (PCSA…, PCSE…) |
| Dreamcast | CHD, GDI |
| Saturn, Sega CD / Mega CD | CHD, BIN/CUE |
| TurboGrafx-CD / PC Engine CD, Neo Geo CD | CHD, BIN/CUE |
| 3DO, Amiga CD32, Philips CD-i | CHD, BIN/CUE |
| GameCube, Wii | RVZ, ISO, GCZ (and WBFS for Wii) |
| N64 | .z64, .n64 and .v64 (any byte order), zipped |
| NES, SNES, GB, GBA, DS | the ROM, or zipped |
| Switch (both consoles) | NUP first, the preferred format (no keys needed; see below), and for Switch, NSP and XCI with the player's keys (NSZ and XCZ too, if your recomp can read them), not only extracted exefs/romfs |
| Xbox | ISO (XISO), or an extracted folder |
| Xbox 360 | ISO, or an extracted folder with default.xex |

CHD is the format most disc-based backups come in, and the one players ask for most. Reading it is a small library ([libchdr](https://github.com/rtissera/libchdr), BSD licensed).

**`.nup` is the preferred format on both Switch consoles.** A `.nup`, for a game on either Switch console, can hold the base game with its update and DLC, so Easy Setup shows those rows as included and asks for nothing more ([An update or DLC in the player's .nup](SETUP-INPUTS.md#an-update-or-dlc-in-the-players-nup)). It's unencrypted, so no prod.keys or title.keys are needed. And a player can make one from what they already have, an extracted exefs/romfs folder or a Switch XCI/NSP, with their own dump and their own keys, using one of these tools:

- [NUP](https://github.com/a55uka/nup), the official tool
- [Game Format Converter](https://github.com/Mr-Shizzy/Game-Format-Converter)
- [Game Format Converter Enhanced](https://github.com/Xarishark/Game-Format-Converter-Enhanced), which also converts encrypted XCI/NSP files with the player's own keys

Accept `.nup` first, then a Switch NSP or XCI with the player's keys where you can read it.

An `.nsz` is a compressed NSP and an `.xcz` a compressed XCI. If your recomp can read them, list them with the other two: `"extensions": ["xci", "nsp", "xcz", "nsz"]`. An input that lists only `xci` and `nsp` is never offered a player's `.nsz` or `.xcz`, and turns one away when it's picked.

**Make the player's own copy and keys easy to use.** Where a decrypted dump exists (a decrypted PS3 ISO, a dumped PS4 or PS5 folder, a decrypted Vita game), accept it as is, so players don't have to run a separate tool first. Where the game has to be decrypted (Switch NSP and XCI, for example; a `.nup` is unencrypted and needs none), read the player's own keys from a file they point to, with an option like `--prod-keys <path>`. Then a launcher can pass the keys file the player picked for your game (RecompLauncher asks for it only for the formats whose `requires` names it), instead of the player copying it into your folder. Never ship keys yourself.

**Check the copy, then say what's wrong.** If you know the good dumps (from [Redump](http://redump.org) or [No-Intro](https://no-intro.org)), check against them. When a file is wrong, say why in one line ("This is the PAL version. The recomp needs the USA one.") instead of crashing later.

**Let the game's location be passed in.** A `--game <path>` option (a file or a folder) means launchers, scripts and Steam shortcuts can start your recomp without anyone moving files around. Keep your own picker for everyone else.

### Releases

- **Tag every release with a version** (`v1.2.0`) and attach the builds to the GitHub release, not just to the README or Actions.
- **Ship one program, and keep it the one players start.** Don't ship a builder that makes the game's program. If the game has to be built on the player's PC, the program you ship (`MyRecomp.exe`) builds it and then runs it, and the player never sees the built binary. Don't name it "builder", "compiler" or the like, and never change what the player starts after the build: `start.program`, their shortcut and their Steam entry stay on the program you shipped. [LostOdysseyRecomp](https://github.com/freefrank/LostOdysseyRecomp/blob/main/recomplauncher.json) works this way: `LostOdysseyRecomp.exe --prepare-content` is its setup step, and the same `LostOdysseyRecomp.exe` is the game.
- **Name every file for what it is**, the same way every time: `yourgame-1.2.0-windows-x64.zip`, `-linux-x86_64.AppImage`, `-macos-arm64.zip`. [Releases that install cleanly](#releases-that-install-cleanly) has the rest: the words a launcher picks a file by, one portable Linux AppImage that runs from wherever it's unpacked ([Your AppImage has to run unpacked](#your-appimage-has-to-run-unpacked)), `source` in a source archive's name, and no installers.
- **Build for Linux and Mac too** when you can. A lot of players are on Steam Deck. A Linux build is a
  Linux program, not the Windows one through Proton or Wine (see
  [Releases that install cleanly](#releases-that-install-cleanly)).
- **Say what changed** in the release notes, even in one line.

### On the player's PC

- **One data folder, and a way to move it.** Take one option for where everything goes (saves, settings, caches, logs), like portable emulators do. Without it, use the system's usual per-user folder, and say where in the README. A launcher can then keep all of it with the game: RecompLauncher passes `{data}` (`RECOMPLAUNCHER_DATA`), see [Where your game writes](#where-your-game-writes).
- **Settings in a file a person can read**: TOML, INI or JSON, with every option written out and commented. Don't hide settings in the registry.
- **Logs in a known place**, kept for the last few runs, so players can send them when something breaks.
- **Controllers through SDL**, with buttons that can be remapped and a sensible default for Xbox, PlayStation and Switch pads.
- **No admin rights, no installer.** Unzip and play: RecompLauncher doesn't run installers (`.msi` or setup `.exe`).
- **Don't download anything at first start** without asking.

### Extras that players notice

- **recomplauncher.json (this guide)**: one-click setup and your settings on the game's page in RecompLauncher.
- **[Recomp Achievements](https://github.com/elripalda/RecompAchievements)**: achievements, Beaten and Mastered, leaderboards. It can also sign players in to RetroAchievements (casual) for console recomps.
- **A "Get it on RecompLauncher" badge** in your README, from the [press kit](https://recomplauncher.com/press).
- **A short "How to play" at the top of the README**: what copy of the game you need, and where to put it.

## Get listed

Recomps on recomplauncher.com are in the launcher. Decomps are welcome too, and so is a clean
reimplementation: new code that is neither a decomp nor a recomp. If yours isn't there yet:

1. **Make your source public.** All the code that builds the program has to be in your public git
   repo, as normal files rather than a source zip, so anyone can read it and see what changed.
   Please also let a CI, for example GitHub Actions, build your releases from that code, rather than
   uploading a zip made by hand. Any license is fine. We ask for one, but don't require it. What
   counts, and why we ask this, is in [Why We Only List Open Source Projects](OPEN-SOURCE.md).
2. **Put `recomplauncher.json` in your release first** (see [Where the file goes](#where-the-file-goes)).
   Without it, players set your game up by hand. A pack needs it: its games come only from there.
3. **Make a free [developer account](https://recomplauncher.com/developers?signup=1)** and sign in
   with GitHub. A project on GitHub can't be sent without one. Send it from the GitHub account it
   belongs to, or from a public member of its organization.
4. **[Submit it](https://recomplauncher.com/submit?platform=pc)** with its repo.

Already listed and adding `recomplauncher.json`? Nothing to do: the next release you publish
carries it.

## How Recommended is picked

A game with two versions or more (two recomps of the same game, say) gets one Recommended version,
on the website and in the launcher. The tag carries the reason in a few words: "Easy Setup · Most
downloaded · 85% from players". The ranking is the same for every player. An admin can pin a
version by hand; a pinned one shows no reason. The launcher only lists the versions a player's
computer can run, so when the Recommended version has no build for it, the launcher marks the
most downloaded one it can run instead.

Each version gets a score out of 100:

| Part | Points | How |
| --- | --- | --- |
| Players' rating | 45 | The players' score from their reports (0 to 100%). Under 3 reports it counts as 40%. |
| Downloads | 30 | Against the game's most downloaded version, which gets all 30. A tenth of its downloads gets half; a hundredth or less gets 0. |
| Easy Setup | 12 | `start`, plus the copy the player picks: `game`, or a required input of role `game` or `disc` ([Launch](#launch-plays-from-recomplauncher)) |
| Settings in the launcher | 8 | [`settings`](#settings-what-the-player-can-change) |
| Save backups | 3 | [`saves`](#saves) |
| Copy check | 2 | A copy check ([`check` or `dumps`](#ids-for-each-console)) |

A feature from your own `recomplauncher.json` counts in full. One that only comes from the profile
the launcher team wrote for your game counts 70%. Only the file in your release counts (see
[Where the file goes](#where-the-file-goes)).

Three guards keep it from jumping around:

- A version that 5 or more players rate under 50% is only picked when every version is.
- A version with fewer than 5 reports never beats one with 5 or more.
- The version Recommended now keeps it until another scores 8 more, unless players clearly rate
  the other one higher: 50 reports or more, and at least 5 points above.

Versions that aren't out yet are left out.

Two examples:

- **Ocarina of Time.** Longshot (99% from 4,706 reports) stayed behind Hey Listen (87% from 251),
  because it had been scored without its Easy Setup and then led by less than 8. Now a version
  with 50 reports or more that players rate 5 points higher takes it at once, so Longshot does.
- **A new version.** A newer recomp with a higher rating from 4 reports can't take Recommended
  from a version with 5 reports or more. From its 5th report it counts like the others, and still
  needs to score 8 more than the current one (or be clearly rated higher, as above).

What you can do:

- Ship `recomplauncher.json` in every release, with Easy Setup (`start` and the player's copy),
  your [`settings`](#settings-what-the-player-can-change), [`saves`](#saves) and a copy check
  ([`check` or `dumps`](#ids-for-each-console)).
- Keep your releases working, so players rate them well. Ratings and downloads are worth 75 of the
  100 points; nothing else makes up for a release players can't play.

Changes show on the store's next publish.

## Checking your file

The launcher has tools for this. In Settings, open Developers and turn on Developer tools.

1. **Add your build.** Use "Add a build" and pick your recomp's folder, the one with your program
   and `recomplauncher.json`. It shows in your Library as a local build. Nothing is downloaded, and
   the launcher never updates, moves or deletes that folder.
2. **Read the check.** The build opens on its Developer tab. It reads your file fresh each time
   and lists what it found: where Play starts, what the setup screen asks for, each settings file
   and the choice each setting shows right now. Problems are marked in red, things worth a look in
   yellow. JSON mistakes show the line and column. It also sums up how the game is set up
   (launches with the player's copy, or needs a one-time step) and what it can do.
   It also flags, in yellow, a step that builds from the player's copy without `prepare.done`, and
   in red, paths your game writes to outside `{install}` and `{data}`. Neither stops your game.
   No file yet? "Make a starter file" writes one next to your program to begin from.
3. **Try it like a player.** Set it up with your own disc, change a setting, then open your
   settings file: only the keys you listed should have changed. Press Play: your game should start
   without your own launcher.
4. **Change the file and press Check again.** No restart needed.

Add `"name"` to your file and the local build goes by that name.

If you'd rather check a release the way players get it, install it from the Catalog and open its
page. A file the launcher can't read is skipped whole, and the Launcher Support box says so.

Stuck? Open an issue and we'll help.

## Achievements

Recomp Achievements is RecompLauncher's achievement system: achievements pop up as players earn them, whole games can be Mastered, and Ranked points go on the leaderboards. A small C library in your recomp reports unlocks to the launcher, using the game's own achievements (Xbox 360), rules on console memory, or events you fire from your code. The list of achievements can ship in your `recomplauncher.json`, and so can your game's own leaderboards.

Everything you need is in the [Recomp Achievements repository](https://github.com/elripalda/RecompAchievements). Xbox 360 recomps on a recent ReXGlue build may already work without any change.

### `achievements`: your list in the file

You add an achievement to your code and to your file, and both reach players with the same release:

```c
rl_ach_event("beat_final_boss");
```

```json
"achievements": [
  { "id": 1, "title": "Off We Go", "description": "Finish the tutorial", "type": "progression", "event": "tutorial_done", "icon": "flag" },
  { "id": 2, "title": "Credits Roll", "description": "Beat the game", "points": 50, "type": "win", "event": "beat_final_boss", "icon": "crown" },
  { "id": 3, "title": "Untouchable", "description": "Beat the game without taking a hit", "points": 50, "bonus": true, "event": "no_hit_run" }
]
```

| Field | Needed | What it is |
| --- | --- | --- |
| `id` | Yes | The achievement's number: a whole number from 1 to 2147483647, used once in the list |
| `title` | Yes | Its name, in English, up to 80 letters |
| `description` | Yes | What the player has to do, in English, up to 240 letters |
| `event` | This or `trigger` | The name your game fires: letters, digits and `_ . : -`, up to 80 |
| `trigger` | This or `event` | A rule on the console's memory, written as an rcheevos condition, up to 4000 letters. Not for Xbox 360 and Dreamcast games |
| `points` | No | What it's worth: 5, 10, 25 or 50. Left out: 5 |
| `type` | No | `progression` (a step of the story), `win` (finishes the game) or `missable` |
| `bonus` | No | `true`: not needed for Mastered. A `win` can't be a bonus |
| `icon` | No | A built-in icon, with a colour if you like: `trophy`, `trophy:blue`. The names are in the [list format](https://github.com/elripalda/RecompAchievements/blob/main/docs/SPEC.md) |

A list has 1 to 300 achievements. [examples/achievements.json](examples/achievements.json) is a whole file with a list.

**A number never changes.** Players' unlocks are stored by `id`, not by title. Give number 3 to another achievement and everyone who had the old one now has the new one, without earning it. So keep every number as it is, give a new achievement a number you never used, and don't use a removed one's number again. Titles, descriptions, icons and points can change.

**Nobody checks the list before it goes live.** It's live with its release, like everything else in the file, so check the numbers yourself before you publish.

**Your game already has a list on our website?** Start from that one: **Copy as a section** there gives you the whole list for your file, with the numbers players' unlocks are stored under. Don't number it again by hand.

**Where the list goes:**

| Your release | Where |
| --- | --- |
| One game | At the top of the file |
| A pack ([`games`](#games-several-games-or-one-game-for-several-consoles)) | In each game's own entry. One at the top counts for nothing |
| One game in editions | In each edition's own entry. Editions share nothing, so an edition without a list has no achievements |

In a pack it looks like this. The second game has no leaderboards, so it leaves them out:

```json
"games": [
  {
    "id": "one", "name": "My Game", "args": ["--game=one"],
    "achievements": [
      { "id": 1, "title": "Credits Roll", "description": "Beat the game", "points": 50, "type": "win", "event": "beat_final_boss" }
    ],
    "leaderboards": [
      { "id": 1, "title": "Fastest Run", "format": "millisecs" }
    ]
  },
  {
    "id": "two", "name": "My Game 2", "args": ["--game=two"],
    "achievements": [
      { "id": 1, "title": "The Sequel", "description": "Beat the second game", "points": 50, "type": "win", "event": "beat_second_game" }
    ]
  }
]
```

Each list has its own numbers, so two games of a pack can both have a number 1.

**Xbox 360 games.** The game's own achievements work without a list. You can add achievements of your own beside them: number them from 100001, because the lower numbers are the game's, and unlock them with `event`; `trigger` doesn't work there. They count for Mastered, together with the game's own, unless you mark them `bonus`.

**Mistakes.** One wrong entry and the whole list isn't used, because a list that's one short would hand out Mastered too early. The rest of the file still works, and players can still install and play your game. A missing comma or quote is worse: then the whole file can't be read, and your game has no Easy Setup until it's fixed. The launcher's Developer tab finds both, so [check your file](#checking-your-file) before every release.

**Other launchers may read the list and show it**, like the rest of the file. Nobody has to ask us or you.

#### `leaderboards`: scores and times

Your game can have leaderboards of its own, for a score or a time. Write them beside `achievements`, in the same place, and send the results from your code:

```c
rl_ach_lboard(1, run_in_milliseconds);
```

```json
"leaderboards": [
  { "id": 1, "title": "Fastest Run", "description": "From the first level to the credits", "format": "millisecs" },
  { "id": 2, "title": "Most Coins", "format": "score" }
]
```

| Field | Needed | What it is |
| --- | --- | --- |
| `id` | Yes | The leaderboard's number: a whole number from 1 to 2147483647, used once among the leaderboards. An achievement can have the same one |
| `title` | Yes | Its name, in English, up to 80 letters |
| `description` | No | What counts, in English, up to 240 letters |
| `format` | Yes | What a result is. `score` and `value`: a number. `millisecs`, `seconds` and `minutes`: a time in that unit. `frames` and `time`: a time in frames, 60 a second |
| `lower_is_better` | No | `true` or `false`. Left out: `true` for a time, `false` for `score` and `value` |
| `mem` | No | A rule on the console's memory that finds the result by itself, in one string as the List Builder writes it: `STA:...::CAN:...::SUB:...::VAL:...`, up to 4000 letters. Left out: your code sends the results. Not for Xbox 360 and Dreamcast games |

A game can have 1 to 100 leaderboards, and they need `achievements` beside them. One mistake in either and none of the list is used. Both together are in [examples/achievements.json](examples/achievements.json).

**Only what a leaderboard is goes in the file.** Players' results, their ranks and what counts as Ranked stay on our website. Another launcher can read the same leaderboards and keep results of its own players.

**A number never changes here either.** Results are stored by it. Give number 1 to another leaderboard, or change its `format` or `lower_is_better`, and the old results are compared with new ones that mean something else. Take a leaderboard out and it's no longer shown; its results are kept, and are back when its number is.

**Leaderboards you already have on our website** stay there, and work as before, until your file has `leaderboards`. From then on the file decides, also when you leave them out again. **Copy as a section** gives you the ones you have, with their numbers, so every player's results stay.

#### Try it on your own PC

**Without the launcher.** Start your game with `RL_ACH_TEST` set to your file. This works for a list at the top of the file, not for the lists in `games`. On Windows, set the same variable before you start your game.

```sh
RL_ACH_TEST=recomplauncher.json ./your-recomp
```

Each unlock is written to the console and to `rl_achievements_test.log`, with the achievement's title, and each leaderboard result with its number. An event that isn't on your list is marked PROBLEM.

**In the launcher.** The launcher doesn't take the list from a build you added, so put it where it looks for lists being tried:

1. Sign in with an account that has achievements, and [add your build](#checking-your-file).
2. Copy your `recomplauncher.json` to `achievements/dev-lists/<game id>.json` in the [launcher's data folder](TROUBLESHOOTING.md). The game id is the one in your game's links (`recomplauncher://game/<game id>`). For a game that isn't listed yet it's `local-` and the build's name, like `local-hopper`. For an Xbox 360 game, add `"console": "x360"` beside `achievements` in this copy.
3. For a game of a pack or an edition, always use the build's name and the `id` of its entry in `games`, like `local-hopper-collection--one.json`, and put only that entry's lists in it: `{ "achievements": [ ... ], "leaderboards": [ ... ] }`. For an Xbox 360 game: `{ "console": "x360", "achievements": [ ... ], "leaderboards": [ ... ] }`.
4. Press Play. What you unlock shows on the game's Achievements tab. An achievement without `points` shows 0 there while you test, and 5 once it's live.

That `"console"` line is only for the test list: don't add it beside `achievements` at the top of your `recomplauncher.json`. Without it the launcher doesn't know in a test that the game has achievements of its own, so those can be missing and Mastered can come too early. Once your list is live, the website takes care of it.

Take the file out again when you're done: it goes before the website's list. In a game that's listed, what you unlock this way can count on your account like any other unlock.

### A list made by players

You don't have to write the list yourself. Players who know your game can build it with the [List Builder](https://recomplauncher.com/achievements/make) on the website: achievements, leaderboards and the Now Playing line shown on their profiles. Each game has a post in the achievement-sets forum on our [Discord](https://discord.gg/FUzqGM2cvf), where you can plan it with them. The team checks every list before it goes live.

- **Memory rules:** the makers write the rules, so your recomp only needs the library.
- **Events:** the makers name each achievement's event, and you add one line for each in your code. Leaderboard scores go to each board's number, and you set the Now Playing line yourself. Agree on the names and numbers in the forum post.
- **The game's own achievements (Xbox 360):** nothing to add. The makers only mark which ones are story steps, which one finishes the game and which can be missed.

### RetroAchievements (casual)

RetroAchievements lets recomps and decomps use its existing achievement sets in casual mode. The Recomp Achievements library has an optional RetroAchievements part for this: players sign in to their own RetroAchievements account from your game's menu, and the same memory reading drives both systems. It fits recomps of console games whose memory RetroAchievements sets read (N64 and similar). Decomps that use events, and Xbox 360 recomps, can't use it.

The two stay separate. RetroAchievements unlocks go from your game straight to retroachievements.org and never count toward Recomp Achievements, and RecompLauncher never shows anyone's RetroAchievements progress. The steps, the rules (casual only, use the set as it is, a name of your own for your game) and the credit to show are in the library's [RetroAchievements guide](https://github.com/elripalda/RecompAchievements/blob/main/docs/retroachievements.md).

When your release does this, add `retroachievements` to your `recomplauncher.json`, and its page on recomplauncher.com shows a small "Works with RetroAchievements (casual)" note:

```json
"retroachievements": true
```

Leave it out when the game doesn't sign in to RetroAchievements itself.
