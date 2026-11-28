# FAQ

## What's a recomp?

A recomp is a native PC version of a console game. Its developer rebuilds the original game's code so it runs directly on your PC, with no emulator in between. That usually means higher frame rates, widescreen, mods and full controller support.

## Is this legal?

RecompLauncher doesn't include any games or game files, and it never downloads them. Every recomp comes from its developer's own GitHub, and you set it up with your own copy of the game, from a disc or a digital purchase you own.

Some recomps also need keys or other files from your own console. The launcher never downloads those either. You supply them from hardware you own.

## Does it cost anything?

No. The launcher is free and open source under the GPL v3, and so is every recomp listed on it. Accounts are free and optional.

## What systems does it run on?

- **Windows** 10 or 11, 64-bit
- **Linux**, including the Steam Deck. Windows-only recomps can run through umu-run and GE-Proton, which the launcher can set up for you.
- **Mac** with Apple Silicon. This is newer, and Mac versions of recomps depend on each developer.

## Do I need an account?

No. Everything works without one. A free account adds cloud saves, so the same save follows you between your PC, your TV PC and a handheld, and keeps your library in sync.

## Where does it keep my files?

| What | Where |
|---|---|
| Games | `C:\Recomp Library` on Windows, `~/Games/Recomp Library` on Linux and Mac. You can change it or add more folders in Settings. |
| Settings and covers | The launcher's data folder: `%APPDATA%\com.recomplauncher.app` on Windows, `~/.local/share/com.recomplauncher.app` on Linux, `~/Library/Application Support/com.recomplauncher.app` on Mac |
| Save backups | Beside each game, in its library's `.backups` folder (or a folder you pick on the Saves page) |
| Release zips | Deleted once unpacked. With **Keep downloaded files** on (Settings → Updates and Downloads), each one, updates too, stays as it came in its library's `.downloads` folder, with the date it was released. Each library in Settings → Games and folders has a **Kept Downloads** button for its folder |
| Screenshots | `Pictures\RecompLauncher` |

The Windows default is a short folder near the top of the drive because some games break in long or OneDrive-synced paths.

## Will it touch my saves?

It backs up a game's saves before every update. You can also back up, restore and turn on cloud saves per game from the game's **Saves** tab.

Have another version of the same game installed (another recomp of it)? Its **Saves** tab has **Bring Saves Over**, which copies that version's saves into this one. What this one had is backed up first, and **Put Back** brings it back. Moving saves between versions isn't officially supported: they're different projects, and it only works when both read the same kind of save.

Installing another version of a game you already have asks once: **Switch completely** or **Keep both**. Switching brings your saves along on the new version's first start, moves the launcher's shortcuts for the old one (app menu, desktop) over to it, then uninstalls the old one. If the saves or the shortcuts can't come along, the old version stays. "A Better Version Is Out" asks the same question.

## Does it collect data?

Only if you say yes. The first time you open it, the launcher asks whether to share anonymous usage stats: when it's open and which recomps are being played, under a random ID that isn't linked to you. You can change it any time in **Settings > General**.

## Does it talk to Cloudflare or Google?

Only when your network blocks the launcher's sites (recomplauncher.com and recompstore.com) by their name, the way some school and office firewalls do. The launcher then hides the name, as browsers do: it asks Cloudflare's DNS service (cloudflare-dns.com), or Google's (dns.google) if that doesn't answer, for the site's key, and connects with it. That question names only the site, nothing about you or your games. On a network that doesn't block the sites, nothing is asked.

You choose this in **Settings > Networking > Hide the Site's Name**:

- **Automatic** (the default): the usual connection first. Only when that's blocked does the launcher ask for the key and try again with the name hidden. If that works, it keeps doing so until it closes or the PC moves to another network.
- **Always**: the name is hidden from the start, so the key is asked for when the launcher first reaches its sites.
- **Never**: the name is never hidden and Cloudflare and Google are never asked. On a network that blocks the sites, the launcher then shows Offline.

## Windows says "Windows protected your PC". Is it safe?

Yes. Windows shows that for newer apps it hasn't seen many times yet. The installer is code-signed, and each release lists its file's SHA-256 so you can check you have the real one. Click **More info**, then **Run anyway**.

## How do I add launch options or environment variables to a game?

On the game's **Manage** tab, under **Launch options**. Text you type there is added after everything else when the game starts, like `--fullscreen`. Put a setting with spaces in quotes.

To set environment variables too, write them before `%command%`, the way Steam does: `PROTON_LOG=1 MY_GAME_DATA="D:\My Games\data" %command% --fullscreen`. Everything before `%command%` has to be `NAME=value`; everything after it is passed to the game. Names starting with `RECOMPLAUNCHER` are the launcher's own and can't be set. Desktop shortcuts can't carry variables, so a game with variables in its launch options starts through the launcher.

## A game crashes or looks wrong. Who do I tell?

If it's the game itself, its developer. Every game page links to the developer's GitHub. If it's the launcher (installing, updating, saves, settings), tell me through **Settings > Beta** or [open an issue](https://github.com/elripalda/RecompLauncher/issues/new/choose).

## I make recomps. How do I get mine listed?

Submit it on [recomplauncher.com](https://recomplauncher.com). To get one-click setup, your settings inside the launcher and Big Picture mode support, add a `recomplauncher.json` to your release. The guide is in [DEVELOPERS.md](DEVELOPERS.md).
