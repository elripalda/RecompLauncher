# RecompLauncher 0.95 Beta 1

> [!NOTE]
> This is a beta. Things may change or break while we're in beta. Thanks for your patience.

**RecompLauncher is now on Android.** 0.95 Beta 1 comes out on Windows, Mac, Linux and Android on the same day. It also opens Recomp Achievements to everyone, brings a new look across the whole launcher, and more than 120 improvements and fixes since Beta 70.

## 📱 RecompLauncher for Android

Our first Android release. It runs on Android 8 or newer, on 64-bit phones, tablets, handhelds and TVs. Get it at [recomplauncher.com/get](https://recomplauncher.com/get).

- **Made for Touch**: Home, Catalog, Library and Settings sit on a floating menu, and you swipe between tabs. Home has rows for each kind of game and for what you play, each with See All. The Catalog can sort by Popular, Newest, Recently Updated, Most Played or Alphabetical.
- **Big Picture for Controllers**: pick up a controller and it works right away. Choose the phone's own Big Picture with Cover Flow, or Full Big Picture, which fills the screen around the camera.
- **Achievements on Your Phone**: an Achievements tab, your profile and leaderboard, achievements on every game page, and unlocks from the games you play on your phone.
- **Cloud Saves**: back up your saves, see everything in your cloud (PC saves too), and carry saves between your phone and PC for games that support it.
- **Easy Setup With Your Own Copies**: RecompLauncher finds the game copies on your phone and offers them in each game's file picker. A game that needs setting up opens its Easy Setup sheet right after it installs.
- **Bring Your Own Recomps**: add any game that's already on your phone to your Library.
- **Comfortable on Any Phone**: Display Size (90%, 100% or 110%), an Optimization Mode that switches on by itself on older phones, Bold Text, Reduce Transparency and Reduce Motion.
- **Help When You Need It**: Copy Logs and Report a Problem, both in Settings.

## 🏆 Recomp Achievements Are Open to Everyone

Testing is over. Recomp Achievements is now in open beta, and anyone signed in to a RecompLauncher account can earn achievements in supported recomps, on PC and on Android.

- **Earn Trophies as You Play**: unlocks pop up while you play and earn a gold star. The Achievements tab is your trophy case: your Points, Score, Beaten and Mastered each get their own trophy, next to your progress in every game.
- **Climb the Leaderboards**: see where you rank, with gold, silver and bronze for the top three, and show off your profile on [recomplauncher.com](https://recomplauncher.com/achievements).
- **Better Tracking**: games with achievements are easier to find, every game page has its own Achievements tab, and unlocks still on their way to your profile show as waiting instead of getting lost. Keep Going shows your progress like "1 of 54", and a Casual unlock you earn again live moves up to Ranked.
- **Start Over**: Reset Achievements on a game's Achievements tab lets you earn them again from zero, for example to turn Casual unlocks into Ranked ones.
- **Make Achievement Packs**: anyone can help make achievements for the games they love. Go to [recomplauncher.com/achievements](https://recomplauncher.com/achievements) and choose **Make Achievements** to join. Makers build each game's list together and get credit when it goes live.

## 🛠️ Easy Setup Now Comes From Developers

We no longer write our own setup profiles for recomps. **Each game's developer now adds Easy Setup** in their own project, so it always matches the build you download.

- Games you set up with one of our older profiles keep working. They switch to **Set Up by You** once and keep the program, launch options and save folder they already used.
- The Easy Setup badge, tag and filter only show games whose developer has added support.

**Want Easy Setup for a game you play?** Ask its developer to add RecompLauncher support. Our [developer guide](https://github.com/elripalda/RecompLauncher/blob/main/docs/ADD-SUPPORT.md) shows them how, and it only takes one small file. (Thanks @Xarishark)

## ✨ New Features

- **A New Look**: rounder corners, flat buttons, an icon for each feature on game pages and a cleaner Catalog panel. Settings marks the page you're on the same way the sidebar does. Big Picture and the Android app share the same style.
- **Linux and Mac Builds From Their Own Release**: when a developer ships the Linux or Mac build in a separate release, you get that build. It installs, updates and shows as up to date like any other. (Thanks @Xarishark)
- **Keep Found Games Out of Your Library**: a new setting keeps games that RecompLauncher finds on your drives out of your Library. (Thanks @Magikdidi24)
- **Switch Keys Per Game**: pick the keys file for each Switch game, and a game's requirements can now ask for any kind of file. (Thanks @Xarishark)
- **Setup Files a Project Needs**: a setup step can ask for a file or folder that only its project uses, and tells you exactly which file is wrong. (Thanks @Xarishark)

## 🔧 Improvements

- **A Home Banner That Explains Itself**: each game on the Home banner says why it's there, with bigger logos. The reasons are translated, and dates count calendar days. (Thanks @Xarishark)
- **Lighter on Your PC**: the launcher refreshes your library, play time and Home every 30 minutes, and only while it's on screen. Cover placeholders stop shimmering after a few seconds, even while you scroll the Library, and looping animations rest after a minute with nobody at the launcher.
- **More on Screen**: text at 100% is a little smaller, so more fits.
- **Better Game Pages**: the column beside the tabs stays in place when you switch tabs, the art gets more room, and small art is softened into a clean backdrop instead of looking blurry.
- **Trending This Week Like the Website**: each cover in the row shows its rank, with gold for the top 3, just like recomplauncher.com.
- **The Logo Follows Your Theme**: white in OLED and black in Light, on the desktop and in Big Picture.
- **Play Only Runs Games**: Play never starts an installer or setup program, and a download that's only an installer tells you so. (Thanks @Xarishark)
- **Smarter Updates Tab**: it checks again which releases have a build after your installed build changes, and Go to the Newest picks the newest one that does. (Thanks @luisotavio-dev)
- **Only Updates You Can Install**: the update check skips a newest release that has no build for your PC, like Install already does, and tool downloads are never taken for the game. (Thanks @Xarishark)
- **Setup Options for Proton Games**: a Windows build played through Proton gets the setup options made for Windows. (Thanks @Xarishark)
- **Clearer Free Up Space**: for a game that keeps what it needs, it now says updates build from what the game kept. (Thanks @Xarishark)
- **Your Game Keeps the Controller**: a running game keeps the controller until you switch back to the launcher.
- **Easier Big Picture Settings**: tapping a choice picks it, and each settings tab opens on its first setting.
- **Clearer Cloud Saves**: if a save wasn't copied after you played, the launcher tells you why. (Thanks @Magikdidi24)
- **Better File Pickers**: the ROM picker shows .7z next to .zip for cartridge consoles (thanks @Magikdidi24), and an update or DLC already inside your .nup shows as included (thanks @Xarishark).
- **Better Translations**: plural forms follow the number, rankings like "No. 3 This Week" read right, Star on GitHub follows your language, and French uses "vous". (Thanks @Magikdidi24 and @Xarishark)
- **Series Covers**: games in a series show the latest covers from the catalog.

## 🐛 Fixes

- Fixed a library file that couldn't be read getting saved over. It's now set aside, so nothing is lost. (Thanks @Xarishark)
- Fixed the launcher not starting when one page failed to draw. (Thanks @Xarishark)
- Fixed Home stopping working after the launcher refreshed. (Thanks @thehobbit85)
- Fixed a file the developer replaced on GitHub under the same name not downloading again.
- Fixed achievement check-ins that couldn't be sent while offline. They now go with the next one, and one refused session no longer blocks the rest.
- Fixed shortcuts to a game you set up yourself starting it differently from Play. (Thanks @Xarishark)
- Fixed a moved game's launch options following paths outside its old folder. (Thanks @Xarishark)
- Fixed setup stopping when a step printed text that isn't UTF-8. (Thanks @thehobbit85)
- Fixed the Catalog's filter row in Big Picture running under the scroll bar.
- Fixed a Big Picture install sitting on Getting Ready for good, mostly on Steam Deck. (Thanks @Xarishark)
- Fixed an error each time you left Big Picture.
- Fixed games ignoring launcher settings because a new ini file was written `key = value`. It's now `key=value`. (Thanks @Xarishark)
- Fixed Easy Setup accepting an Xbox 360 title update or DLC as the game. (Thanks @Xarishark)
- Fixed a game with no achievement list yet showing "1 of 0".
- Fixed Hard Corps: Uprising popping an achievement with no name. It was an extra award from the game, not one of its achievements.
- Fixed a scrollbar showing over the sidebar icons in a short window.
- **Windows**: fixed the launcher closing when you opened it again while it was starting. (Thanks @thehobbit85)
- **Linux**: fixed a library drive formatted for Windows being refused, and a failed setup leaving its game marked as set up. (Thanks @Magikdidi24)
- **Android**: fixed "Sessions 0" next to "Under a minute", "1 Players", and a half-empty Played box on the game page.

## 🧑‍💻 For Developers

- The Developer tab now flags a path outside `{install}` and `{data}`, and a `*` before the last part of a saves path. (Thanks @Xarishark)
- The [developer docs](https://github.com/elripalda/RecompLauncher/tree/main/docs) now list the workarounds a recomp must not use, and how to keep save entries in place when moving to `{data}`. (Thanks @Xarishark)

## 📥 Downloads

| System | File |
| --- | --- |
| Windows 10 or 11 | `RecompLauncher_0.95.0-beta.1_x64-setup.exe` |
| Mac (Apple Silicon) | `RecompLauncher_0.95.0-beta.1_aarch64.dmg` |
| Linux | `RecompLauncher_0.95.0-beta.1_amd64.AppImage`, `.deb` or the Arch package |
| Android 8 or newer (64-bit) | `RecompLauncher_0.95.0-beta.1_arm64.apk` |

## 💙 Thanks

A big thank you to everyone who built this release: @Xarishark, @Magikdidi24, @thehobbit85 and @luisotavio-dev.

And to every developer adding RecompLauncher support to their recomp: you make Easy Setup possible. Special thanks to the Afro Samurai Recomp and Forza Horizon 1 ReImagined developers for helping us find setup gaps. Keep sending logs from the crash window and Settings → Beta. Every one helps make the next beta better.

**Full list of changes**: [Beta 70 to 0.95 Beta 1](https://github.com/elripalda/RecompLauncher/compare/v0.90.0-beta.70...v0.95.0-beta.1)
