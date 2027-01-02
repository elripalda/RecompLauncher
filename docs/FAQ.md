# FAQ

## What's a recomp?

A recomp is a native PC version of a console game. Its developer rebuilds the original game's code so it runs directly on your PC, with no emulator in between. That usually means higher frame rates, widescreen, mods and full controller support.

## Is this legal?

RecompLauncher doesn't include any games or game files, and it never downloads them. Every recomp comes from its developer's own GitHub, and you set it up with your own copy of the game, from a disc or a digital purchase you own.

Some recomps also need keys or other files from your own console. The launcher never downloads those either. You supply them from hardware you own.

## Does it cost anything?

No. The launcher is free and open source under the GPL v3. The recomps listed on it are free too, and each developer picks the license for their own code. Accounts are free and optional.

## Why are only open source recomps listed?

Recomps are built on work that other people shared, and when the code is in a public git repo as normal files, not in a source zip, anyone can look at what a program does before running it. We don't check every project's code ourselves, so a listing doesn't mean we did: see [Why We Only List Open Source Projects](OPEN-SOURCE.md).

## What systems does it run on?

- **Windows** 10 or 11, 64-bit
- **Linux**, including the Steam Deck. Windows-only recomps can run through umu-run and GE-Proton, which the launcher can set up for you. With Proton on, when a recomp has a Linux build and a Windows one, the launcher asks which you want the first time, and **Change Build** in its Manage tab switches later.
- **Mac** with Apple Silicon. This is newer, and Mac versions of recomps depend on each developer.

## Do I need an account?

No. Everything works without one. A free account adds cloud saves, so the same save follows you between your PC, your TV PC and a handheld, and keeps your library in sync.

## Where does it keep my files?

| What | Where |
|---|---|
| Games | `C:\Recomp Library` on Windows, `~/Games/Recomp Library` on Linux and Mac. You can change it or add more folders in Settings. |
| Settings and covers | The launcher's data folder: `%APPDATA%\com.recomplauncher.app` on Windows, `~/.local/share/com.recomplauncher.app` on Linux, `~/Library/Application Support/com.recomplauncher.app` on Mac |
| Save backups | Beside each game, in its library's `.backups` folder. For a game outside your libraries, in the `backups` folder of the launcher's data folder, and for a game you added yourself in its `saves` folder. If you pick a folder on the Saves page, the save copies of every game go there |
| Release zips | Deleted once unpacked. With **Keep downloaded files** on (Settings → Updates and Downloads), each one, updates too, stays as it came in its library's `.downloads` folder, with the date it was released. Each library in Settings → Games and folders has a **Kept Downloads** button for its folder |
| Screenshots | `Pictures\RecompLauncher` (on Windows, or a folder you pick in Settings → While Playing) |

The Windows default is a short folder near the top of the drive because some games break in long or OneDrive-synced paths.

## Will it touch my saves?

It backs up a game's saves before every update. You can also back up, restore and turn on cloud saves per game from the game's **Saves** tab.

## What happens when I install another version of a game I have?

Installing another version of the same game (another recomp of it, or the one **A Better Version Is Out** suggests) asks once: **Switch Completely** or **Keep Both**. An update of the version you have never asks.

- **Keep Both** installs the new version next to the old one. Play either.
- **Switch Completely** waits until you first start the new version. Then your saves from the old one come along, unless the new one already has saves of its own (from the cloud on another PC, say): those are never written over. The shortcuts the launcher made for the old version move to the new one, and the old version is uninstalled. Its folder is deleted once a copy of its saves is kept (a folder the launcher didn't make stays where it is), and its play time counts for the new one.

**Switch Completely** is only offered when the launcher knows where both versions save and can copy between them. If it doesn't know where the old one saves, open its **Saves** tab, press **Pick a Folder**, then install the new version again.

If the catalog says the old version's saves don't work in the new one, they aren't copied into it, and the switch still goes ahead. If saves that do work, or the shortcuts, can't come along, the old version stays installed. If its folder isn't there (its drive is unplugged), or the new version's cloud save couldn't be checked (you're offline), nothing is switched yet: start the new version again later, or choose Keep Both. If the old version can't be uninstalled yet, the switch finishes the next time you start the new one.

## Does it collect data?

Only if you say yes. The first time you open it, the launcher asks whether to share anonymous usage stats: when it's open and which recomps are being played, under a random ID that isn't linked to you. You can change it any time in **Settings > General**.

## Does it talk to Cloudflare or Google?

Only when your network blocks the launcher's sites (recomplauncher.com and recompstore.com) by their name, the way some school and office firewalls do. The launcher then hides the name, as browsers do: it asks Cloudflare's DNS service (cloudflare-dns.com), or Google's (dns.google) if that doesn't answer, for the site's key, and connects with it. That question names only the site, nothing about you or your games. On a network that doesn't block the sites, nothing is asked.

You choose this in **Settings > Networking > Hide the Site's Name**:

- **Automatic** (the default): the usual connection first. Only when that's blocked does the launcher ask for the key and try again with the name hidden. If that works, it keeps doing so until it closes or the PC moves to another network.
- **Always**: the name is hidden from the start, so the key is asked for when the launcher first reaches its sites.
- **Never**: the name is never hidden and Cloudflare and Google are never asked. On a network that blocks the sites, the launcher then shows Offline.

## Windows says "Windows protected your PC". Is it safe?

Yes. Windows shows that for newer apps it hasn't seen many times yet. The installer is code-signed (`recomplauncher.exe`, the program it installs, isn't), and each release lists its file's SHA-256 so you can check you have the real one. Click **More info**, then **Run anyway**.

## How do I add launch options or environment variables to a game?

On the game's **Manage** tab, under **Launch options**. Text you type there is added after everything else when the game starts, like `--fullscreen`. Put a setting with spaces in quotes.

To set environment variables too, write them before `%command%`, the way Steam does: `PROTON_LOG=1 MY_GAME_DATA="D:\My Games\data" %command% --fullscreen`. Everything after `%command%` is passed to the game. Names starting with `RECOMPLAUNCHER` are the launcher's own and can't be set.

To start the game through another program, write that program before `%command%` too, after any variables:

- `gamemoderun %command%`
- `mangohud %command%`
- `gamescope -W 1920 -H 1080 -- %command%`

The program has to be installed on your PC. In the Flatpak version of RecompLauncher, games start inside its sandbox, so the program has to be available in there: one installed on the PC itself isn't enough.

A game's desktop or Start menu shortcut starts it through RecompLauncher, so its launch options apply there too. With **Shortcuts Start the Game Directly** on (**Settings → Games and folders**), new shortcuts start the game's own program instead, for front ends like RetroBat. Those can't carry variables or a program to start it through, so a game with either in its launch options still starts through RecompLauncher, and so do some others, like Windows games on Linux.

## How should I organise my ROMs?

Any way you like. The launcher reads what each file is from the file itself, wherever it's kept, so you can keep your games on several disks and add each folder in **Settings → Games and folders**, under **Where do you keep your ROMs?**

A folder's name only matters for a few files the launcher can't tell apart by themselves: a `.chd`, an Xbox or Xbox 360 disc, a PlayStation or PlayStation 2 disc, an Atari 2600 `.bin` or `.rom`, and a Genesis / Mega Drive `.bin`. Keep those in a folder named for their console, like `PS2`, `Sega Saturn` or `Genesis`. Arcade sets go in a folder named `Arcade` or `MAME`. The info button next to **Look again** lists every name it follows ([the full list](GAME-SCANNER.md#folder-names)). **Create Console Folders** makes a folder for each console for you, in one of your ROM folders or a new one you add. The folder has to be empty, so nothing you already have gets mixed in. One that holds only console folders from before gets the missing ones.

## Why does a game I set up with Easy Setup now say Set Up by You?

Easy Setup now comes from each game's own project: the setup file its developer ships in the release (and, for the few games that really need one, a profile of RecompLauncher's made for that release). Many games used to be set up with a profile RecompLauncher wrote itself, and those profiles are no longer used. During the beta, the launcher moved what such a profile did into your own settings once: the program it starts, its launch options and its save folder. Those games play the same, and they're yours to change on their **Manage** tab.

If a game doesn't start the way it used to, set it up again: pick its program on its **Manage** tab and set it up the way its project explains.

## Which file should I use for a Switch game?

For a game on either Switch console, a `.nup`, if the recomp takes one. One `.nup` can hold the game with its update and DLC, so Easy Setup asks for nothing more. It isn't encrypted, so you don't need your prod.keys or title.keys either.

You can make one from your own copy: the extracted game folder (exefs and romfs) or your Switch XCI or NSP. These tools do it:

- [NUP](https://github.com/a55uka/nup), the official tool
- [Game Format Converter](https://github.com/Mr-Shizzy/Game-Format-Converter)
- [Game Format Converter Enhanced](https://github.com/Xarishark/Game-Format-Converter-Enhanced), which also converts an encrypted XCI or NSP with your own keys

Use your own dump and the keys from your own console. A Switch XCI or NSP still works when the recomp takes one, with your keys.

## A game crashes or looks wrong. Who do I tell?

If it's the game itself, its developer. Every game page links to the developer's GitHub. If it's the launcher (installing, updating, saves, settings), tell me through **Settings > Beta** or [open an issue](https://github.com/elripalda/RecompLauncher/issues/new/choose).

## I make recomps. How do I get mine listed?

Submit it on [recomplauncher.com](https://recomplauncher.com). To get one-click setup, your settings inside the launcher and Big Picture mode support, add a `recomplauncher.json` to your release. The guide is in [DEVELOPERS.md](DEVELOPERS.md), and [How Recommended is picked](DEVELOPERS.md#how-recommended-is-picked) explains the Recommended tag on a game with several versions.

## Is recomplauncher.json only for RecompLauncher?

No. The format is open, and any launcher may use the file. Quiver already does. [DEVELOPERS.md](DEVELOPERS.md#any-launcher-can-use-this-file) says more.
