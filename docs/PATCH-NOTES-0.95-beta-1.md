# RecompLauncher 0.95 Beta 1

> [!NOTE]
> This is a beta. Things may change or break while we're in beta. Thanks for your patience.

**RecompLauncher is now on Android.** 0.95 Beta 1 comes out for Windows, Mac, Linux and Android on the same day, with a new look across the whole launcher, Recomp Achievements in open beta, and a big round of fixes from more than 120 changes since Beta 70.

## ✨ Highlights

- 📱 **RecompLauncher for Android.** The first release of the Android app: a phone layout made for touch, Big Picture for controllers, achievements, cloud saves and Easy Setup with your own game copies.
- 🎨 **A new look everywhere.** Rounder corners, flat buttons, feature icons and a panel beside Play, on the desktop, in Big Picture and on phones.
- 🏆 **Recomp Achievements open beta.** Unlocks are sent more reliably, wait safely when you're offline, and show up on your profile.
- 🛠️ **Easy Setup now comes from developers.** See [the note below](#-easy-setup-comes-from-developers-now).
- 🐧 **Linux and Mac builds from their own release.** Recomps that ship their Linux or Mac build separately install and update properly.

## 🛠️ Easy Setup comes from developers now

We no longer write our own setup profiles for recomps. **Easy Setup is added by each game's developer**, in their own project, so it always matches the build you download.

- Games that were set up with one of our older profiles keep working. They move over to **Set Up by You** once, keeping the program, launch options and save folder they already used.
- The Easy Setup badge, tag and filter only show games whose developer added support.

**Want Easy Setup for a game you play?** Ask its developer to add RecompLauncher support. Our [developer guide](https://github.com/elripalda/RecompLauncher/blob/main/docs/ADD-SUPPORT.md) shows them how, and it only takes one small file. Thanks @Xarishark ([#666](https://github.com/elripalda/RecompLauncher/pull/666), [#667](https://github.com/elripalda/RecompLauncher/pull/667))

## 📱 RecompLauncher for Android

The first Android release. It runs on Android 8 or newer, on 64-bit phones, tablets, handhelds and TVs. Download it from [recomplauncher.com/get](https://recomplauncher.com/get).

- **Made for your phone.** Home, Catalog, Library and Settings on a floating menu, with swipes between tabs. More rows on Home by kind of game and by what you play, each with See All. A Sort button in the Catalog (Popular, Newest, Recently Updated, Most Played, Alphabetical). Trending shows how each game moved this week.
- **Big Picture for controllers.** A phone Big Picture with Cover Flow, and Full Big Picture that fills the screen around the camera. A controller works the moment you pick it up, and you're offered the right view for it.
- **Achievements.** An Achievements tab, your profile and leaderboard, achievements on game pages, and unlocks from phone games.
- **Cloud saves.** Back up your saves, see everything in your cloud (PC saves too), and share saves between your phone and PC for games that support it.
- **Easy Setup with your own copies.** RecompLauncher finds your game copies on the phone and offers them in each game's file picker. Games that need one get an Easy Setup sheet right after installing.
- **Bring Your Own Recomps.** Add any game already on your phone to your Library.
- **Comfortable on any phone.** Display size (90%, 100% or 110%), Optimization Mode that turns itself on for older phones, Bold Text, Reduce Transparency and Reduce Motion. Arabic shows every tab correctly.
- **Help when you need it.** Copy Logs and Report a Problem in Settings.

> [!IMPORTANT]
> Used an Android test build? Uninstall it first. The release is signed differently, so it won't install over a test build. Updates after this one install over it as normal.

## 🎨 New look

- **One look across the launcher:** rounder corners, flat buttons, feature icons on game pages, a panel beside Play, a cleaner Catalog panel, and the same style in Big Picture and on phones ([#912](https://github.com/elripalda/RecompLauncher/pull/912))
- **The logo follows the theme:** white in OLED, black in Light, on the desktop and in Big Picture ([#908](https://github.com/elripalda/RecompLauncher/pull/908))
- **Text at 100% is a little smaller,** so more fits on screen ([#906](https://github.com/elripalda/RecompLauncher/pull/906))
- **The game page holds still:** the column beside the tabs stays put when you switch tabs ([#907](https://github.com/elripalda/RecompLauncher/pull/907))
- **The Home banner says why each game is there,** with bigger logos ([#749](https://github.com/elripalda/RecompLauncher/pull/749)). Its reasons are translated and its dates count calendar days. Thanks @Xarishark ([#888](https://github.com/elripalda/RecompLauncher/pull/888))
- Games in a series show the covers the catalog has now ([#808](https://github.com/elripalda/RecompLauncher/pull/808))

## 🏆 Recomp Achievements (open beta)

- The Achievements page and Full Big Picture use open beta wording: anyone signed in can earn them ([#744](https://github.com/elripalda/RecompLauncher/pull/744), [#813](https://github.com/elripalda/RecompLauncher/pull/813))
- **Unlocks waiting to reach your profile** show in the Achievements tab ([#738](https://github.com/elripalda/RecompLauncher/pull/738))
- **Nothing gets lost offline:** check-ins that couldn't be sent go with the next one, and one refused session never blocks the rest ([#737](https://github.com/elripalda/RecompLauncher/pull/737), [#734](https://github.com/elripalda/RecompLauncher/pull/734))
- A store file that can't be read is kept, never written over, and only the website itself can turn achievements off ([#735](https://github.com/elripalda/RecompLauncher/pull/735), [#736](https://github.com/elripalda/RecompLauncher/pull/736))
- Achievement makers' test unlocks stay apart from real ones, and the developer docs explain community-made lists ([#750](https://github.com/elripalda/RecompLauncher/pull/750), [#751](https://github.com/elripalda/RecompLauncher/pull/751))

## 🧩 Setup and your games

- **Play only runs portable games.** RecompLauncher never runs an installer or setup program on Play. A download that's only an installer says so in one line. Thanks @Xarishark ([#864](https://github.com/elripalda/RecompLauncher/pull/864))
- **Switch keys are picked per game,** and a game's requirements can ask for any kind of file. Thanks @Xarishark ([#872](https://github.com/elripalda/RecompLauncher/pull/872))
- A setup step can ask for a file or folder only its project needs, and tell you exactly which file is wrong. Thanks @Xarishark ([#861](https://github.com/elripalda/RecompLauncher/pull/861))
- An update or DLC already inside your .nup shows as included. Thanks @Xarishark ([#857](https://github.com/elripalda/RecompLauncher/pull/857))
- The ROM picker shows .7z next to .zip for cartridge consoles. Thanks @Magikdidi24 ([#674](https://github.com/elripalda/RecompLauncher/pull/674))
- A Linux setup that fails no longer leaves its game marked as set up. Thanks @Magikdidi24 ([#675](https://github.com/elripalda/RecompLauncher/pull/675))
- A step that prints text that isn't UTF-8 keeps running. Thanks @thehobbit85 ([#745](https://github.com/elripalda/RecompLauncher/pull/745))
- Shortcuts to a game you set up yourself start it the same way Play does. Thanks @Xarishark ([#869](https://github.com/elripalda/RecompLauncher/pull/869))
- A moved game's launch options only follow paths inside its old folder. Thanks @Xarishark ([#839](https://github.com/elripalda/RecompLauncher/pull/839))
- New in Settings: **keep found games out of the Library.** Thanks @Magikdidi24 ([#671](https://github.com/elripalda/RecompLauncher/pull/671))

## 🔄 Installs and updates

- **Linux and Mac builds from their own release:** when a recomp puts its Linux or Mac build in a separate release, that's the one you get, and it shows as checked and latest ([#773](https://github.com/elripalda/RecompLauncher/pull/773)). Thanks @Xarishark ([#890](https://github.com/elripalda/RecompLauncher/pull/890))
- A file the developer replaced on GitHub under the same name is downloaded again ([#898](https://github.com/elripalda/RecompLauncher/pull/898))
- The Updates tab checks again which releases have a build after your installed build changes, and Go to the Newest picks the newest one that does. Thanks @luisotavio-dev ([#702](https://github.com/elripalda/RecompLauncher/pull/702), [#703](https://github.com/elripalda/RecompLauncher/pull/703))

## 🎮 Controllers and Big Picture

- **A running game keeps the controller** until you switch back to the launcher ([#754](https://github.com/elripalda/RecompLauncher/pull/754))
- In Big Picture settings, tapping a choice picks it, and the panel shows the first setting when its tab has focus ([#887](https://github.com/elripalda/RecompLauncher/pull/887), [#809](https://github.com/elripalda/RecompLauncher/pull/809))
- The Catalog's filter row in Big Picture stops before the scroll bar ([#919](https://github.com/elripalda/RecompLauncher/pull/919))

## ☁️ Cloud saves

- If a save wasn't copied after you played, the launcher tells you why. Thanks @Magikdidi24 ([#676](https://github.com/elripalda/RecompLauncher/pull/676))
- Phones and PCs share cloud saves for games that support it ([#791](https://github.com/elripalda/RecompLauncher/pull/791))

## 🛡️ Stability

- **Your library is safe:** a library file that can't be read is set aside, never saved over. Thanks @Xarishark ([#720](https://github.com/elripalda/RecompLauncher/pull/720))
- A page that fails to draw no longer stops the launcher from starting. Thanks @Xarishark ([#819](https://github.com/elripalda/RecompLauncher/pull/819))
- **Windows:** opening the launcher again while it's starting no longer closes it. Thanks @thehobbit85 ([#748](https://github.com/elripalda/RecompLauncher/pull/748))
- **Linux:** a library drive formatted for Windows is tried instead of refused. Thanks @Magikdidi24 ([#679](https://github.com/elripalda/RecompLauncher/pull/679))
- Home keeps working after the launcher refreshes. Thanks @thehobbit85 ([#706](https://github.com/elripalda/RecompLauncher/pull/706))
- The launcher checks your library, play time and Home every 30 minutes, and only while it's in front, so it's lighter on your PC and our servers ([#867](https://github.com/elripalda/RecompLauncher/pull/867))

## 🌍 Languages

- Plural forms where a number changes the words, and rankings like "No. 3 This Week" read right. Thanks @Magikdidi24 and @Xarishark ([#672](https://github.com/elripalda/RecompLauncher/pull/672), [#877](https://github.com/elripalda/RecompLauncher/pull/877))
- Star on GitHub updates when you change language, and French uses "vous". Thanks @Xarishark ([#891](https://github.com/elripalda/RecompLauncher/pull/891))

## 📥 Downloads

| System | File |
| --- | --- |
| Windows 10 or 11 | `RecompLauncher_0.95.0-beta.1_x64-setup.exe` |
| Mac (Apple Silicon) | `RecompLauncher_0.95.0-beta.1_aarch64.dmg` |
| Linux | `RecompLauncher_0.95.0-beta.1_amd64.AppImage` or `.deb`, Arch package |
| Android 8 or newer (64-bit) | `RecompLauncher_0.95.0-beta.1_arm64.apk` |

## 💙 Thanks

A big thank you to everyone who built this one: @Xarishark, @Magikdidi24, @thehobbit85 and @luisotavio-dev.

And to every developer adding RecompLauncher support to their recomp: you're what makes Easy Setup possible. Keep the logs coming from the crash window and Settings → Beta. Every one helps make the next beta better.
