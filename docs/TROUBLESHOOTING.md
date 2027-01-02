# Troubleshooting

## Getting logs

When a game crashes, the launcher shows a crash screen with the game's log. Use its button to send the log. It goes straight to me, and to the developer if it's their game's problem.

For anything else, **Settings → Report a Problem** sends a note with the launcher's log, and the game's if you pick one.

To attach the logs yourself (on Discord, GitHub or anywhere else you ask for help), use **Settings → About → Troubleshoot → Export Logs**. It saves `RecompLauncher-logs-<date>.zip` on your desktop and shows it in its folder. Inside:

- `launcher-trail.log`: what the launcher did, newest at the end.
- `launcher-and-pc.txt`: your launcher version, your PC's parts, your installed games and recent downloads.
- `games/<game>/`: for each installed game, how the launcher last started it, what it printed, its ReShade log and the newest log it wrote itself.

Logs can show folder paths, which may include your user name. Look through the zip before you post it somewhere public.

If you need the files yourself, they're in the launcher's data folder:

| System | Data folder |
|---|---|
| Windows | `%APPDATA%\com.recomplauncher.app` |
| Linux | `~/.local/share/com.recomplauncher.app` |
| Mac | `~/Library/Application Support/com.recomplauncher.app` |

- `launcher-trail.log` is the launcher's own log.
- `game-output\` has what each game printed while it ran, one file per game.
- `looks\<game>\ReShade.log` is there if you use Looks (screen effects) on Windows.
- Many games also write their own log inside their install folder. Use **Open Its Folder** on the game's page.

## Windows says "Windows protected your PC"

Windows shows this for newer apps. Click **More info**, then **Run anyway**. Each release lists the installer's SHA-256 if you want to check the file.

## macOS cannot verify the developer

Mac releases from 0.95 Beta 2 on are signed with RecompLauncher's Apple Developer ID and notarized by Apple, so macOS opens them normally. Older releases and test builds are ad-hoc signed, without a Developer ID certificate or notarization: macOS may block their first launch because it cannot verify the developer or check the app for malicious software.

If you downloaded RecompLauncher from the project's [Releases](https://github.com/elripalda/RecompLauncher/releases) and trust that copy:

1. Open the DMG and drag **RecompLauncher.app** into **Applications**.
2. Try opening the app from **Applications** once, then dismiss the warning.
3. Open **System Settings > Privacy & Security**, scroll down to **Security**, and click **Open Anyway** for RecompLauncher.
4. Confirm with **Open** when prompted. macOS remembers this exception for the app.

These steps follow [Apple's instructions for opening an app from an unidentified developer](https://support.apple.com/en-us/102445). They apply to the developer/notarization warning; if macOS says the app is damaged or will damage your computer, stop and check the download instead. Leave Gatekeeper enabled.

## Your antivirus blocks the launcher or a game

The Windows installer is code-signed. `recomplauncher.exe`, the program it installs, isn't. Every download comes from the developer's own GitHub. Some antivirus apps flag new or unsigned programs by mistake, especially recomps, which load game code in ways scanners find unusual.

- Make sure you downloaded it from [Releases](https://github.com/elripalda/RecompLauncher/releases) or recomplauncher.com.
- Tell me on Discord which antivirus it was and what it said. A screenshot helps. I report false positives to the antivirus company.
- If **Smart App Control** blocks the launcher or a game, read what Windows says first. If it calls the program harmful, leave Smart App Control on and don't run the program. Usually it's only that the program isn't signed. For a game, ask its developer to sign it. Windows can't allow just one program, so the other way is to turn Smart App Control off, in **Windows Security > App & browser control > Smart App Control settings**. Your PC then does without that protection for every program, and on some PCs you can only turn it on again by resetting or reinstalling Windows. On a work or school PC, ask whoever manages it.

## The launcher won't open on Windows

If it shows a box instead of its window, the box says why:

- **"RecompLauncher couldn't open its window, because Microsoft Edge WebView2 is missing or damaged on this PC."** If it's missing, install it from [Microsoft's WebView2 page](https://developer.microsoft.com/microsoft-edge/webview2/consumer/). If it's damaged, repair it in **Settings > Apps > Installed apps > Microsoft Edge WebView2 Runtime > Modify > Repair**. If it isn't listed there, download it from the same page, right-click the file and choose **Run as administrator**. This needs the internet, and Windows may ask for administrator permission. Then open RecompLauncher again.
- **"RecompLauncher couldn't start."** Report it on [GitHub](https://github.com/elripalda/RecompLauncher/issues) and attach `launcher-trail.log` from `%APPDATA%\com.recomplauncher.app`.

## A game won't start

1. Read the recomp's README on the game's page. If the recomp needs something on your PC first, its README explains it.
2. Make sure your copy of the game is the version the recomp asks for. The game's page says what it needs under **Before You Play**.
3. Update your graphics driver.
4. Try **Reinstall** from the game's page. Your saves stay.
5. Still stuck? Send the log from the crash screen, or ask in the [Discord](https://discord.gg/FUzqGM2cvf).

If Play says **This release is an installer**, the recomp's download is only a setup program (an `.msi` or a setup `.exe`). RecompLauncher plays recomps that come as portable files and doesn't run installers. Run its setup yourself from **Open Its Folder** on the game's page, then choose the program it installed with **Set Game Executable** in the game's Manage tab. You can also ask the recomp's developer for a zip.

## A button does two things at once in a game

For example, B is the game's own B and also opens its menu. While Steam is open, its **Desktop Layout** turns the buttons of a Steam Controller or a Steam Deck into keyboard keys (B is Escape). Steam doesn't know about a game you start with the launcher's own Play, so it leaves that layout on, and the game gets both the button and the key.

- Hold the **Menu** button (Start on some controllers) for a few seconds in the game. That switches Steam to its gamepad layout.
- Or use **Add to Steam** in the game's menu and start the game from Steam, which then picks the gamepad layout by itself.
- To change it for good, edit the Desktop Layout in Steam's own controller settings.

## Windows recomps on Linux won't start

Windows-only recomps run through umu-run and GE-Proton on Linux. If the launcher says the Steam Runtime didn't finish downloading, use **Repair Runtime** in Settings and start the game again.

## A download fails or gets stuck

- Check your connection, then pause and resume it from **Downloads**.
- Make sure the drive with your Recomp Library has enough space.
- Every download is checked against GitHub's checksum. If a check fails, the file is thrown away and you can try again. When the developer replaced the file under the same name a moment ago, the launcher asks GitHub again by itself and downloads the new file, checked against its new checksum.

## The launcher says it's offline

It only needs the internet for the game list, updates, accounts and cloud saves. Installed games still play offline. It goes back online by itself once it can reach recomplauncher.com again.

If the website opens in your browser but the launcher still says Offline, your network may block the site by its name (some school and office firewalls do). Check that **Settings > Networking > Hide the Site's Name** isn't set to **Never**: on **Automatic** the launcher hides the name the way browsers do when it's blocked. An antivirus's web protection can cut the connection too: allow RecompLauncher in it. If your network needs a proxy, set it in the same place. The [FAQ](FAQ.md#does-it-talk-to-cloudflare-or-google) says what hiding the name asks Cloudflare and Google.

If it keeps going Offline, send your logs (**Settings > About > Export Logs**): each time it stops asking the site, the log says what it asked for and why that failed.

## Cloud saves aren't syncing

Make sure you're signed in and cloud saves are on for that game in its **Saves** tab. If a sync fails, the launcher tries again by itself and shows when the next try is.

## Resetting the launcher

- **Settings > Start Over > Reset Settings** puts every setting back to how it started. Your games, saves, library folders and pinned games stay.
- From the same place you can run first-time setup again.
- For a completely fresh start, close the launcher and delete its data folder (see the table above). This removes your settings, your list of games and the save backups of games outside your Recomp Library and of games you added yourself, so copy anything you want to keep first. The other games in your Recomp Library and their save backups (the `.backups` folder there) aren't touched.

## Reinstalling

Uninstall from Windows Settings (or remove the app on Linux or Mac) and install the latest version from [Releases](https://github.com/elripalda/RecompLauncher/releases). Your data folder and games stay unless you delete them yourself.

If the data folder is gone too (a new Windows, say) but your Recomp Library is still there, pick that folder in **Settings > Games and folders** and press **Look for My Games** in **Settings > Bring Your Games**, then **Add Them** under **Ready to Add**. The games in it come back where they are. **Pick a Folder** there takes the library folder too, and also shows the ones it can't name by itself.
