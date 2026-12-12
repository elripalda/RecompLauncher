# Building RecompLauncher

The launcher is a [Tauri](https://tauri.app) app: a Rust core (`src-tauri/`) and a window made of
plain HTML, CSS and JavaScript (`ui/`).

## What you need

You need [Rust](https://rustup.rs) 1.90 or newer, Node.js 20 or newer and
[CMake](https://cmake.org). CMake builds SDL 3, which reads controllers; it's compiled into the
launcher, so there is no SDL library to ship or install. On Windows you also need Rust's default
MSVC toolchain, with the Visual Studio C++ build tools it asks for. The Build Tools come with a
CMake of their own if you tick "C++ CMake tools for Windows" in the installer. On Linux you also
need the WebKitGTK libraries (`libwebkit2gtk-4.1-dev`, see the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)) and `libudev-dev`.

On Windows, a checkout in a deep folder can break SDL's build with MSBuild's "could not create
the new file tracking log file" (its paths go past 260 characters). Build with the Ninja
generator instead (`CMAKE_GENERATOR=Ninja`, with `ninja` on your PATH; Visual Studio's CMake
folder has one), or clone to a shorter path.

```
npm ci
npm run dev        # run it
npm test           # the core's tests
npm run build      # installer for this system
```

On Windows, `npm run build` makes the installer in `src-tauri/target/release/bundle/nsis/`. The
released installer also has RecompLauncher's own install screens; to add them, install
[NSIS](https://nsis.sourceforge.io) (with its folder on your PATH) and run `python tools/brand-installer.py src-tauri/target/release`
after the build.

### Arch Linux (native x86_64 package)

Use `bash tools/build-arch-package.sh --noconfirm` to build a native pacman package
from this checkout. The result is in `dist/arch/`; install it with
`sudo pacman -U dist/arch/recomplauncher-0.90.0beta.42-1-x86_64.pkg.tar.zst`.
See [the Arch packaging guide](../packaging/arch/README.md) for dependencies,
version spelling, rebuilding and updates. The Arch CI job also adds this format
to release drafts. Flatpak has its own [build guide](../packaging/flatpak/README.md).

### Nix and NixOS

The repository is a flake: `nix build` builds the launcher, and `nix develop` opens a shell with
everything `npm run dev` needs. See [the Nix packaging guide](../packaging/nix/README.md). The
`Nix` workflow builds it on pull requests that touch it; like the Flatpak build, it isn't a
required check.

### macOS (initial Apple Silicon support)

Install Xcode Command Line Tools, Rust, CMake (for example `brew install cmake`) and Node.js 20
or newer, then run:

```sh
npm ci
npm test -- --locked
npm run build:macos -- -- --locked
```

This builds `aarch64-apple-darwin`. The application and disk image are in
`src-tauri/target/aarch64-apple-darwin/release/bundle/macos/` and `bundle/dmg/`.
The platform configuration also makes `npm run build` produce an app and disk image on a Mac.
The deployment target is macOS 11; this is a build target, not a claim that every older macOS
release has been tested. Intel launcher builds are not part of this initial support.

The **PR checks** workflow tests and builds on an Apple Silicon `macos-26` runner.
Its `installers-macos-26` artifact contains a ZIP, a DMG and SHA-256 checksums, retained for
14 days. These are test builds: the workflow does not publish releases, and does not use an
Apple Developer ID certificate or notarization. The app is ad-hoc signed. ZIP packaging uses
`ditto` to preserve the application's links and permissions.

#### Signing Mac releases

**Release builds** signs the Mac app with the Developer ID certificate, has Apple notarize it and
staples the ticket to it, so it opens like any other Mac app. The run stops if the certificate
isn't set up, and its Mac job checks that Gatekeeper accepts the app and that it starts. Set up
once, on the Mac, by the Apple Developer account's Account Holder:

1. **The certificate.** In Xcode, Settings > Accounts, add the Apple ID and choose the team. Click
   Manage Certificates, then + and **Developer ID Application**. A certificate made for another
   app of the same team works too.
2. **Export it.** In Keychain Access, under login > My Certificates, find "Developer ID
   Application: … (TEAM ID)". Right-click it, Export, and save it as a `.p12` with a password of
   your choosing.
3. **A password for notarizing.** At [account.apple.com](https://account.apple.com), Sign-In and
   Security > App-Specific Passwords, make one called "RecompLauncher notarize".
4. **The team ID** is the ten characters in brackets in the certificate's name.
5. **Give them to GitHub** as repository secrets, from Terminal on the Mac. Each `gh secret set`
   asks for the value and hides it:

   ```sh
   base64 -i ~/Desktop/DeveloperID.p12 | gh secret set APPLE_CERTIFICATE -R elripalda/RecompLauncher
   gh secret set APPLE_CERTIFICATE_PASSWORD -R elripalda/RecompLauncher   # the .p12's password
   gh secret set APPLE_ID -R elripalda/RecompLauncher                     # the Apple ID's email
   gh secret set APPLE_APP_SPECIFIC_PASSWORD -R elripalda/RecompLauncher  # from step 3
   gh secret set APPLE_TEAM_ID -R elripalda/RecompLauncher                # from step 4
   ```

   Then delete the `.p12` from the Desktop; the certificate stays in the keychain. Never put these
   values in a file in the repository, an issue or a chat.

Only the release workflow, which runs on a version tag or by hand, gets these secrets. Pull
request builds never do, so a pull request from a fork can't sign anything.

To sign a build on the Mac itself, with the certificate in the keychain:
`APPLE_SIGNING_IDENTITY="Developer ID Application" APPLE_ID=… APPLE_PASSWORD=… APPLE_TEAM_ID=… npm run build:macos`
(`APPLE_PASSWORD` is the app-specific password).

For game installation, Mac releases may be a ZIP, a DMG, a RAR or a 7z containing an `.app` or
a native executable. A DMG is mounted read-only, its apps and folders copied out, and unmounted
again; the shortcut to /Applications is skipped. A ZIP is preferred when a release has both.
A download holding one ZIP and no app or program beside it (a readme or a ROM may be) is
treated as a packaging wrapper: the ZIP is unpacked in place, with a bounded nesting depth.
Archives inside the application are left alone. ARM64 and universal game executables are
supported on Apple Silicon; Intel-only games and Windows/Linux games are not translated.
The launcher's own DMG is a separate, supported distribution format.

Choose Program accepts a Mac `.app`; the launcher reads `CFBundleExecutable` from its
`Contents/Info.plist`. A game update replaces the complete app bundle rather than merging its
contents. Saves/settings beside the bundle and in the game's normal Application Support folder
are retained. Changes made inside the application bundle are replaced with the developer's
release; games should keep player data outside their signed bundle.

The launcher updates itself on Mac from the release's DMG: Update Now downloads it, checks its
`sha256`, mounts it read-only, checks that the app inside is the version on offer and that its
ad hoc signature verifies (an app that fails either check is refused), swaps it in for the running
RecompLauncher.app and opens it again. The previous app is kept aside until the new one has run
for 20 seconds; if the new one crashes or macOS stops it before then, the previous one is put
back and opens, and it tells the player the update didn't start. Twice from the same file and
that update isn't offered again. When the running app's folder can't be written (it runs
from the DMG itself, from a folder macOS moved it to, or from one only an administrator can
change), or the feed's file isn't a `.dmg`, the DMG link opens instead for a manual install.
A Windows/Linux-only version feed must not offer an update on Mac. To advertise a Mac release,
the site can add a `macos` entry with `arch: "arm64"` (or `"universal"`), `url`, `sha256`, and
optional `version`, `notes` and `min`. No Mac release is advertised until that entry exists.
The site's release feed and signing credentials are managed separately from this repository.

In-game screenshot capture, visual effects and platform-specific overlays are not implemented
for Mac in this release. Controller and game compatibility depend on the individual recomp;
a successful launcher build does not establish compatibility for every catalog entry.

Zelda 64: Recompiled v1.2.2 has a known Mac shutdown crash: closing the game can show
"Zelda64Recompiled quit unexpectedly" after gameplay has stopped. This also happens when
the game is launched directly; see [Zelda issue #583](https://github.com/Zelda64Recomp/Zelda64Recomp/issues/583).
Its graphics library has a [merged Metal ownership fix](https://github.com/renderbag/plume/pull/97),
but the published v1.2.2 game predates that fix. Installing or reinstalling the same game release
does not fix it. The launcher preserves the developer's game bundle and does not patch its code.

A build you make yourself won't be byte-for-byte the same file as a release (the compiler stamps
times and paths into it), so its checksum won't match. The code it's built from is this code.

### Building and running with a boundary around it

The Flatpak build already runs inside a sandbox with a fixed list of what it may reach. `sandbox/`
is the same idea for the other builds — a `.deb`, an AppImage, or this checkout — with the list in
a JSON file you can read:

- `sandbox/build-in-container.sh` builds the Linux bundles in a container that sees this checkout
  read-only, with the pass that produces the artifacts running with the network off;
- `sandbox/rl-sandbox` starts the launcher under bubblewrap with only the folders named in a small
  JSON config — the game library and disc images you list, and nothing else from your home.

It is optional and Linux-only, and the commands above are still the normal way to build. See
[sandbox/README.md](../sandbox/README.md), which includes scripts that check the boundary instead of
assuming it.

### Testing against a copy of the site

Set `RL_API` to point the launcher somewhere other than recomplauncher.com, for example
`RL_API=http://127.0.0.1:8120 npm run dev`. It reads `/pc-catalog.json` and
`/api/gh.php?repo=owner/name` (the same JSON as GitHub's releases API).

### Testing a build with an agent

Start the launcher with `RECOMPLAUNCHER_TEST_CONTROL` set to a token of your own, and an MCP client
(an AI agent, or a script) can drive it: see [TEST-CONTROL.md](TEST-CONTROL.md). It's off otherwise.

## Android (test builds)

The Android app is in early testing and isn't released. It needs Android 8.0 or newer (the RAR unpacker and installing other apps both need it). It's the same Rust core and window as
the PC launcher, built with Tauri's Android support; the Android Studio project is
`src-tauri/gen/android`.

The Android build leaves out what only a PC has: the tray icon, global shortcuts, a second copy
handing over to the first, Discord status and the picture clipboard. Controllers are read by the
window (`navigator.getGamepads`) instead of SDL. Window calls a phone doesn't have (minimise,
full screen, frameless windows) do nothing there; `src-tauri/src/mobile.rs` keeps the shared code
the same for both. `pads_mobile.rs` and `tray_mobile.rs` stand in for `pads.rs` and `tray.rs`.

To build it yourself you need Android Studio (its SDK and NDK), Java 17 and the Rust target:

```
rustup target add aarch64-linux-android
export ANDROID_HOME=<your Android SDK>   NDK_HOME=$ANDROID_HOME/ndk/<version>
npx tauri android build --apk --split-per-abi --target aarch64
```

The release build is optimized and stripped (about a third of the old debug build's size). Test
builds sign it with the machine's debug key (`build.gradle.kts`); the workflow keeps that key
between runs, so a new test APK installs over the last one.

Releases (from 0.95 Beta 1) are signed with RecompLauncher's own key instead: `release.yml` passes it
in as `RL_ANDROID_KEYSTORE` (from the `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`
secrets; alias `recomplauncher`, key password the same as the keystore's). Android only installs
an update signed with the same key as the installed app, so that key never changes. A test APK
and a release are signed differently: going from one to the other means uninstalling first.
Each release's `versionCode` is made from its version so it always goes up: 0.95.0-beta.1 is
9500001, 0.95.0-beta.2 is 9500002, 0.95.0 is 9500999. The release APK is
`RecompLauncher_<version>_arm64.apk`.

On Android there's no desktop view. There are two layouts instead:

- **The phone layout** (`ui/phone.js`, `ui/phone.css`) when no controller is in use: an app made for
  fingers, upright or sideways. Home, Catalog, Library and Settings are tabs on a floating menu (at
  the bottom upright, down the side away from the camera sideways); the player picks 3 to 5 of them
  in Settings, and can add Downloads or Coming Soon. A swipe moves between tabs, a cover grows into
  its game page, and pages inside pages slide in from the right (a swipe from the left edge goes
  back). Get installs in place, like an app store, and turns into Open. No button hints. Android's
  Back closes the topmost thing (a sheet, search, the game page, a page inside a page), then goes
  to Home, and from Home puts the launcher in the background.
  The design is drawn for a phone about 433 points wide. A narrower phone scales it down; a tablet
  (or anything whose short side is over 560) draws it bigger in proportion, up to 1.7 times, so
  words, buttons and covers keep their size against the screen. Settings, Display size (90%, 100% or 110%,
  `phone_size`) scales it from there, and Big Picture size (`phone_bp_size`) does the same for the
  phone's Big Picture mode. The screen is drawn with CSS `zoom`, not a scaled picture of it, so text
  and edges stay sharp (`rin()` reads boxes in the design's own pixels). Android tells the page
  how tall the status bar and gesture line are (`android_insets`, and again whenever they change),
  the page draws behind them, and nothing readable sits under the clock or the camera. The bars'
  icons follow the theme (`android_edges`), and taps can buzz (`android_haptic`, Settings, Vibrate
  on taps). The player's choices are kept in settings.ui (`phone_tabs`, `phone_labels`,
  `phone_haptics`, `phone_size`, `phone_libview`, `pad_tv`, and the Accessibility switches below).
  Pictures are fetched at the size they show on this screen (`sharpOf` in app.js: the width in CSS
  pixels times the screen's pixel density). Up to 960 pixels the site's smaller copy is used
  (`thumb.php`); bigger than that, the original, so backdrops and banners stay sharp on a phone's
  dense screen and on tablets. Covers a fast swipe is about to reach are asked for about a screen
  ahead (an IntersectionObserver in phone.js turns their lazy loading off), and a game page's big
  cover opens with the copy that was just tapped and swaps to the sharp one once it has decoded
  (`shownFirst`, `sharpen`), so it never flashes empty. Labels, buttons and headings on the phone
  are in title case (Display Size, Vibrate on Taps, Critic and Player Score); descriptions stay in
  sentence case. About has Support Us (it opens recomplauncher.com/support; the website decides where that goes).
  The launcher's window opens before the core has finished starting, so the first `get_state` can
  come too early on a slow phone or emulator: app.js asks again for a few seconds. Settings that
  never came in are never written back (`S.settingsMissing`): a half-empty copy would be refused.
  Home's top left shows the RecompLauncher mark and name. Held sideways, the search and profile
  buttons sit right above the side bar, and on a wide screen Settings lays its boxes out in two
  columns and the account page puts the profile beside its settings (cloud space, Back Up Every
  Game, this phone's name for its save copies, and shortcuts).
  Catalog's All games comes in 30 at a time as the page scrolls, and Trending is the week's top 10
  (filled from the most played when the chart is short).
  Only the tab on screen is redrawn when something changes; the others are marked stale and drawn
  when the browser is idle or a swipe starts towards them (`fresh`, `drawLater`). Tabs that aren't
  on screen or next to it, and the tabs under an open game page, are left out of layout
  (`content-visibility`), as are a game page's lower parts until they come near. Wide art loads at
  about the size it's shown (`heroUrl(a, w)`, the site's 960 and 640 copies), and a blurred cover
  standing in for it at 160. Lists pulled past their top or end give a little and spring back
  (touch events only listened to, never held, so scrolling stays native).
  Settings: Account, Appearance, Covers and names (Covers Only `hide_names`, Console Labels on
  Covers `cover_labels`, Show Game Names `game_names`, Show Game Media `game_media`: the desktop's own
  settings), Menu bar, Big Picture (style, size), Catalog and updates (Hide AI-assisted Recomps,
  PC Discovery, Refresh Catalog, Check for Game Updates, Check for Launcher Updates, Bring Your Own Recomps),
  Reviews (Ask After Playing, Your Reviews), Storage, Accessibility, Help and privacy (Report a
  Problem, the two sharing switches), Start over (Reset settings, Run first-time setup again), About.
  Big Picture's Settings has the same rows. Check for Launcher Updates reads `version.json`'s
  `android` entry (`url`, `version`, `notes`); the APK downloads in the browser and Android installs
  it over this one. Bring Your Own Recomps runs the Library check now: any listed game installed
  some other way (a download, another app) joins the Library. It also lists the phone's other apps
  (`android_apps`, launcher icons, system apps left out); Add puts one in the Library as
  `android:<package>` (`android_add_app`) with a cover and icon drawn from its icon. It opens by
  that package, leaves the Library when it's uninstalled, and Remove From Library leaves the app. Report a Problem sends
  `beta_feedback` with the area `Android`, and the game's log when one is picked.
  PC Discovery (`pc_discovery`, off at first): the Catalog gets a Phone | PC choice, and PC lists
  the recomps that play on a computer, with their consoles, sort and pages; search shows them under
  On PC. They come from `pc-catalog.json` (`pc_list`, kept as `cache/pc-discovery.json`, never mixed
  into the phone's own list) and are joined to the window's catalog marked `pc_only` (`pcMix` in
  `phone.js`), so a page, Save and reviews work as for any game. Nothing installs them: the page
  says Plays on PC with its systems, and Save puts it in the account's Library for the PC
  launcher. A game the phone has shows once, as its phone version; a PC game's versions once, as
  the website's pick.
  First-time setup (`ftsOpen`, when `setup_done` is false): Welcome, Allow installing games, Back up
  your saves (All files access), Games already on this phone, the two sharing switches, the account
  (sign-in opens the browser), done. No language step (the phone's) and no "how will you play". Big
  Picture on a TV or with a controller skips it.
  Installing: Android must allow RecompLauncher to install apps. Before anything downloads,
  `startInstall` asks `android_install_allowed`; when it isn't allowed a sheet offers Android's
  page, and the install carries on by itself when the player comes back allowed (`droidInstallGate`).
  Accessibility: **Bold text** (`phone_bold`: the text face points at heavier font files,
  `--ff` in `phone.css`), **Reduce transparency** (`phone_solid`), **Optimization mode** (`phone_lite`: no frosted glass, glows, shadows,
  start-up cover wall or moving extras, and no animations, for older phones), **Reduce motion**
  (`phone_still`: pages change in place, no slides or zooms; the phone's own reduce-motion setting
  does the same) and **High contrast** (`phone_contrast`: brighter secondary text and edges).
  Each game shows once in every list, as on the desktop (`oneEach` over the website's Versions,
  worked out again only when the catalog, the library or what's hidden changes): the version you
  play, else the recommended one. Its page has an "{n} versions" pill (a row in Big Picture mode)
  that opens a sheet listing them all.
  A game's page has the same player reviews as the desktop (`loadReports`, score, filters, write,
  edit and delete, sheets in `phone.js` "Reviews"; reviews with words in them come first), the IGDB
  about text, score and facts (Wikipedia's when the catalog has none), and rows for the README,
  From the developer (description and credits) and Updates. Updates lists the releases folded to
  their names (the newest open), tagged Latest version and Installed; one with an Android app in it
  can be installed from there. Going back to an older one uninstalls the game first (Android won't
  put an older app over a newer one), then installs it once the player is back; `android::install`
  takes the picked tag and marks it `pinned`. Android doesn't say when a game closes, so `more.js`
  notes when a game is opened and, when the launcher comes back, counts the session in its play
  time (`android_played`, under 12 hours) and, after 10 minutes or more, asks how it ran. The page
  shows Played, This week, This month, Sessions and Longest (`playBox`), in both layouts.
- **Big Picture mode** with a controller, or picked in Settings. Which one depends on the device
  (`droidPhone()` / `droidHandheld()` in `app.js`, from `android_device`: smallest screen width and
  a built-in controller, `ScreenPlugin.kt` `device`). A phone (narrower than 600dp, no built-in
  controller) gets the phone layout's own (`phone.js`, Big Picture section; `.ph-bp` in
  `phone.css`): full screen and sideways, always dark, six sections like the desktop (Home,
  Library, Catalog with search and console chips, Downloads, Achievements, Settings; LB and RB),
  Home is the focused game's art over a centred shelf of covers, then rows (Continue playing,
  Trending, Saved, Recently updated, Just added, Popular on Android). A game's page has its facts,
  About, reviews, README, notes, updates, achievements and More like this, and its menu (Y). The
  d-pad moves to the nearest thing that way, A presses it, B goes back (sheet, menu, game, Home).
  Button hints show only while a controller or keyboard is in use; a finger taps (on the shelf,
  the first tap shows a game, the next opens it). Any button pressed on a controller switches to
  it, unless Settings, Open with a controller is off (Android tells the page about a controller
  only once a button is pressed). Unplugging the last controller goes back to the phone layout when
  a controller is what opened it. Settings, Start in Big Picture mode (`start_in_tv`) opens the
  launcher in it; then Android's Back on Home puts the launcher in the background, otherwise it
  goes back to the phone layout. tv.js hands every way in to it (`window.phoneBp`): its `enter()`,
  the controller (`pad()`), Back and the unplug.
  A tablet, a handheld (a built-in controller; it starts in Big Picture mode) and an Android TV get
  the desktop's Big Picture mode (`ui/tv.js`). Settings, Big Picture style (`bp_style`) lets any
  touch screen pick: Phone (this one) or Full (tv.js); both settings pages switch it.
  Going in or out never shows a half-turned page: a dark cover fades in, the screen turns (Android
  crossfades the turn), `settle()` waits until the page size stops changing, the new layout draws
  under the cover, and the cover fades away. tv.js uses the same wait (`window.screenSettle`).

In the desktop's Big Picture mode on Android, Settings leaves out what only a PC has (monitor, tray, start with your PC, Discord, controller as
a mouse), and on Auto size draws the stage a little bigger (1600×900) so words stay readable.
Below a 1800-wide stage (that phone size, or a small tablet) the bar tightens (`narrow` on the
stage): shorter side gaps, tighter tabs, every section name on one line. On Android the bar shows
just the mark, not the name. The tab highlight is measured again whenever the bar changes size
(a `ResizeObserver` on it, and once the font has loaded), so it always sits under the open
section. Dragging a page or a row measures its size once when the finger lands, draws the move once
a frame, gives a little past either end and springs back, and a flick carries on and slows down.
While the finger is down the page has no easing at all (`heldMax` in `setScroll`): touch moves
that come slower than frames, as an emulator's do, used to switch the half-second ease back on
between moves and the page trailed behind the finger. On Android the page's faded top and bottom
edges are cut straight (no mask over the moving page), the focused game's glow is blurred less,
wide cards fetch art sized for the screen (`wideArt`) and fewer full-size backdrops are kept
ready. Which way the window
turns follows the layout: Big Picture mode only sideways, the phone layout as the phone is held and
as its rotation lock says (`ScreenPlugin.kt`). Both layouts get the whole window, the camera
hole's side too (`MainActivity.kt`), and keep their words and buttons clear of it: the phone layout
from `android_insets`, Big Picture mode by widening its side margins by the hole's size (`--cut` on
the stage, `readCut` in `tv.js`), so its backdrop fills the screen instead of a black strip.

The app icon is an adaptive icon (`mipmap-anydpi-v26`): a transparent mark inside the middle
66dp every launcher shape keeps, over a dark gradient, plus a one-colour version for themed icons.
Android 12 and newer always show a splash screen; it's the start-up screen's dark blue with no
icon (`values-v31/themes.xml`), so it hands straight over to the launcher's own start-up screen
(the logo over a wall of covers, the last ones seen kept for an instant start; none in
Optimization mode).

Cloud saves on Android: a phone's games are Android apps, and Android keeps each app's own folders
(`Android/data`, its private storage) away from every other app. The launcher can copy only saves a
game keeps in the phone's shared storage, and only after the player allows All files access
(`MANAGE_EXTERNAL_STORAGE`; read and write storage on Android 10 and older), asked for from the
Saves tab (`filesAccess` and `askFilesAccess` in `ApkPlugin.kt`). Where a game keeps them comes
from the catalog's `android_saves` (set per game on the website), each starting `{storage}/`, which
`saves.rs` fills with the shared storage folder once access is allowed (`storage_place_ok` turns
away anything else). Android doesn't say when a game closes, so Play marks the session open and the
copy is made when the launcher is back in front (`android_back`, which finishes open sessions the
way the PC's play watcher does). Phone copies go to the account under the cloud id `<id>.android`,
apart from a PC's copies of the same game, since the two usually keep different files. A game whose
catalog entry has `android_saves_shared` (Phone and PC share saves, ticked on the website when both
builds save the same files in the same number of folders, in the same order) uses its plain `<id>`
on the phone too, so the phone and a PC restore each other's copies: restore puts the copy's first
folder's files in this device's first save folder, and so on, and refuses a copy from the other kind
of device whose folders don't line up (`made_elsewhere` in `saves.rs`). Before Play the
cloud check works as on a PC; without All files access the game just plays with the phone's save.

A game that keeps its saves in its own private folders can carry the save door
(`docs/android/RecompSaveDoor.java`, a ContentProvider at `<package>.recompsaves` that answers only
this launcher, checked by package name and signing certificate). Each time the Library follows the
device (`android::sync`), `doors` in `ApkPlugin.kt` asks the installed games which have one and how
many save folders it names; door.rs keeps the answer. Such a game's save places are `{door}/0`,
`{door}/1`, ..., unless the catalog names `android_saves`, which win. `saves::resolve` puts them in
`.savedoor` in the game's folder in the launcher's own storage: a copy of the game's saves.
`cloud::reach` brings the copy up to date through the door before anything reads it (`doorPull`;
an unreachable door is an error, never an empty save), and `saves::restore` sends it back
(`doorPush`) before the restore counts as done. Files go up under a temporary name and are moved
into place, so the game never finds half a save. No All files access is needed for a door.
`android_saves_shared` (the listing's or the developer's) lets a door game share the PC's copies.

The desktop view isn't drawn at all on Android: `ui/droid.js` marks the page from `<head>` so it
never shows at start-up, and `render()` builds nothing for it. It goes the other way too: only
Android loads the phone layout. `droid.js` writes `phone.css` into the page on Android only (it isn't
in `index.html`), and `phone.js` stops at its first line on Windows, Linux and Mac, so none of its
styles, listeners or timers are there (`tests/desktop-no-phone.test.cjs`). The launcher tells the page which
system it's on before any of the page's scripts run (`page_os` in `lib.rs` sets `window.__RL_OS__`).
The web view's own name (its user agent) is never asked: WebKitGTK on a Linux handheld calls itself
"Linux; like Android 4.4", which once hid the desktop view on a ROG Ally. Android also draws lighter by default
(no moving backdrop, no blurs), as a handheld PC does. The phone layout patches the page that's
showing instead of rebuilding it, and each page keeps its place when you come back to it.

Android's web engine (Android System WebView) can be years old on a TV box, an emulator or a phone
that isn't updated. Styles that an older engine doesn't know need a plain version beside them:
`tv.css` ends with one for every colour-mixing rule (a test checks none is missing), and
`phone.css` has one for shapes. Settings → About in the phone layout shows the engine's version.

The launcher doesn't set an Android game up from the inside: no Game Settings, no checks of the
PC's parts. A game there is an app of its own, and Android keeps its files out of every other app's
reach, so the launcher can't put the player's copy where the game reads it. Play opens the game,
and the game asks for what it needs itself (`profile::find` gives no profile on Android).

Easy Setup on Android works with that: the game asks, and the player's copy is a tap away. Once
All files access is allowed, the launcher looks through shared storage (every folder but `Android`
and hidden ones) for game files, and matches them to the Android list's games the way the PC's
Your Games are matched (`phone_copies.rs` on `roms.rs`; `android_copies`, the last look kept in
`cache/phone-copies.json`). The files it finds are offered in Android's file picker under
RecompLauncher (`CopiesProvider.kt`, a `DocumentsProvider`), read-only and straight from where they
are; only the picker can list them, and a game gets the one file the player picks. A game's page
shows its copy, and a game whose project sets up the player's copy on PC (the catalog's
`support.easy_setup`) says it needs one until it's found, with Look Again (or Allow Access).
Settings, Easy Setup, Your Game Copies lists every copy and the games it's for. The first look runs
when a page wants one; after that, Look Again.

Its game list is the website's Android list (`/api/pc.php?a=android`: the same shape as
`pc-catalog.json`, with each game's Android download), not `pc-catalog.json`. While Android is
hidden on the website only testers get it, so the request carries the player's sign-in; signed
out, or with an account that isn't a tester, Home says so and offers Sign In. Each game's release
and version are its Android app's (`android_tag`, `android_version`), so updates work as on PC.

Install downloads the game's APK from that release (the file `assets.android` names), checks it is
the app the store checked (`android_package`, and the SHA-256 of its signing certificate against
`android_sig`), and hands it to Android's own installer, which asks the player to confirm
(`src-tauri/src/android.rs`, `ApkPlugin.kt`). Play opens the app, and Uninstall asks Android to
remove it. The Library follows what's installed on the device: it's checked at start and whenever
the launcher comes back to the front, so a game installed or removed outside the launcher shows
right. The first install asks the player to let RecompLauncher install apps.

The Android workflow (`.github/workflows/android.yml`) builds the same APK on GitHub for every
pull request that changes code the Android app is built from (the shared Rust core in `src-tauri/src`,
the page in `ui/`, the Android project, dependencies and app settings), or when run by hand. A change
made for Windows, Linux or Mac can break the Android app, so it's checked there too; files only the PC
builds use (installers, Linux and Mac setup) don't start it. It keeps the APK for a week (time to put it on a phone). It also opens the APK on an
Android emulator and prints a few small screenshots (base64 JPEG between `=====SHOT` lines) and
the app's log into the job's log (`.github/scripts/android-smoke.sh`). The job fails when the app
doesn't stay open: a Java crash, a Rust panic, Android closing it or finding it stuck. If the emulator
itself stops answering, that's a warning, not a failure.

## Pull request builds

The `PR checks` GitHub Actions workflow runs the Rust and UI tests and builds installers on
Windows, Linux and macOS for every pull request, pushes to `main`, and manual runs. Download
the `installers-windows-latest`, `installers-ubuntu-24.04` or `installers-macos-26` artifact from
a successful workflow run for the NSIS `.exe`, Linux `.deb` and `.AppImage`, or Mac app ZIP
and `.dmg` packages. The Mac job builds natively on Apple Silicon, using the default
`src-tauri/target/release/bundle/` output path before staging its artifacts. Artifacts
are retained for 14 days; these builds do not publish a release. Windows CI packages
use Tauri's standard installer screens; the optional branding step above is not run.

A separate `Arch Linux package` reusable workflow builds a native x86_64 `.pkg.tar.zst`
on Arch Linux for these events. Manual runs retain `installers-arch-x86_64` for three
days. Release builds include the package in the draft; updates use `pacman -U`.

A repository administrator must require `Build and test (Windows)`,
`Build and test (Linux)` and `Build and test (macOS)` in the target branch's ruleset
to block merging when any platform check fails. The names follow the system, not the runner
label, so moving a job to a newer runner does not change them. The workflow alone does not enforce merge restrictions.

## How it's put together

- `src-tauri/src/assets.rs` picks which release file is the build for this PC.
- `src-tauri/src/catalog.rs` reads the catalog and releases, with copies on disk.
  Install and updates use the release the store checked (`tag`); a Linux or Mac build can come
  from a release of its own (`linux_tag`, `macos_tag`; `catalog_tag_for` in `lib.rs`).
- `src-tauri/src/install.rs` downloads, checks, unpacks, and finds the program to start.
- `src-tauri/src/library.rs` keeps what's installed and the settings (`library.json`).
- `src-tauri/src/manage.rs` moves games, backs up saves and checks the PC.
- `src-tauri/src/roms.rs` finds the player's own games in their folders.
- `src-tauri/src/shortcuts.rs` makes desktop shortcuts and Steam entries.
- `src-tauri/src/pads.rs` reads controllers through SDL 3 on every system, even while a game is in
  front. A `gamecontrollerdb.txt` in the launcher's data folder (`com.recomplauncher.app` in the
  system's app data folder, or `data` beside the program in portable mode) adds SDL mappings for
  controllers SDL doesn't know.
- `src-tauri/src/webkit_pads.rs` turns WebKitGTK's own controller reading off in the Linux window, so
  SDL is the only reader (WebKitGTK's could spin a core at 100% after a controller reconnected, #709).
- `src-tauri/src/media.rs` keeps cover art on disk and copies screenshots to the clipboard.
- `src-tauri/src/ingame.rs` handles the quick menu, hotkeys and taking screenshots.
- `src-tauri/src/mods.rs` installs mods from Thunderstore and `gamebanana.rs` from GameBanana;
  `info.rs` reads Wikipedia; `discord.rs` sets the Discord status.
- `src-tauri/src/files.rs` lists drives and folders for the launcher's file browser.
- `src-tauri/src/saves.rs` finds where each game saves and keeps copies; `cloud.rs` signs the PC in to a
  RecompStore account and sends copies to it ([LAUNCHER-API.md](LAUNCHER-API.md) has the website's side).
- `src-tauri/src/tray.rs` is the icon by the clock.
- `src-tauri/src/profile.rs` reads a recomp's `recomplauncher.json` (examples are in
  [`docs/examples/`](examples)): how to start it with the player's copy and which settings to show.
- `src-tauri/src/looks.rs` gets ReShade, writes a game's look, and puts ReShade where the game loads it
  for one start. The effects are in `src-tauri/looks/`; `ui/looks.js` draws the same ones for the previews.
- `src-tauri/src/prof.rs` asks the website for a player's gamer profile (level, ring, title, calling card) and
  keeps the last answer for offline; `ui/player-card.js` draws it (the sidebar's account row, Settings > Account).
- `src-tauri/src/lib.rs` has the commands the window calls, and starts games.
- `src-tauri/src/test_control/` is the MCP server for testing a build with an agent, off unless
  it's asked for ([TEST-CONTROL.md](TEST-CONTROL.md)).
- `ui/` is the window (app.js), Big Picture mode (tv.js), first-time setup (firstrun.js), accounts and the Saves tab (account.js) and the quick menu
  (overlay.html): plain HTML, CSS and JavaScript, no build step.
- `ui/i18n.js` puts the window in the player's language, from `ui/i18n/<code>.json`.
  `python3 tools/launcher-i18n.py` lists every text and checks the translations.

## License

GPL-3.0-or-later. See [LICENSE](../LICENSE). Each recomp has its own license, set by its developer.
