# Making a RecompLauncher Plugin

A plugin adds a page to the launcher's sidebar, items to a game's right-click menu, or both. It's a small web page (HTML, CSS and JavaScript) packed in a `.rlplugin` file, which is a zip.

Pages, menu items and tabs show on the desktop only. In Big Picture a player can get plugins, turn them on and off and update them, but not open their pages.

Players install it from **Settings → Plugins → Install From File…**, see what it asks for, and can turn it off or uninstall it any time.

There's a working example in [`docs/examples/plugin-example`](examples/plugin-example): Game Notes, which keeps a note for each game.

## What's in a plugin

```
my-plugin.rlplugin
├── plugin.json
├── index.html
├── app.js
├── style.css
└── icon.svg
```

`plugin.json` says what it is and what it needs:

```json
{
  "id": "example-notes",
  "name": "Game Notes",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "Keep notes for each game.",
  "icon": "icon.svg",
  "page": { "title": "Game Notes", "entry": "index.html", "icon": "icon.svg" },
  "menu": [{ "id": "note", "label": "Write a Note" }],
  "permissions": ["library.read", "network"],
  "sites": ["example.com"],
  "min_launcher": "0.90.0-beta.4"
}
```

| Field | |
|---|---|
| `id` | 3 to 40 lowercase letters, numbers and dashes. Installing a file with the same id updates the plugin. |
| `name`, `version` | Required. |
| `author`, `description`, `icon` | Shown in Settings and when the plugin is installed. |
| `page` | Its page in the sidebar. `entry` is the HTML file it opens. |
| `menu` | Up to 8 items for a game's right-click menu. Picking one opens the plugin's page and sends it a `menu` event. Needs a `page`. |
| `permissions` | What it may do (below). Keeping its own settings needs no permission. |
| `sites` | The sites it connects to: host names only, like `example.com`, or `*.example.com` for its subdomains too. Required with `network` or `install`. |
| `game_tab` | `{ "title": "Notes", "entry": "game.html" }`: a tab on every installed game's page showing that page, with `#game=<id>` on its address. Needs `library.read`. |
| `settings` | `true` adds a Settings button for it in Settings → Plugins. It opens your page and sends a `settings` event. Needs a `page`. |
| `min_launcher` | The oldest RecompLauncher version the plugin works with, like `"0.95.0-beta.3"`. An older launcher won't install it and asks the player to update first. |
| `platforms` | The systems it runs on: `windows`, `linux` or `macos`, each with `-x86_64` or `-aarch64` when only one processor will do, like `["windows", "macos-aarch64"]`. Leave it out when it runs everywhere. On any other system it can't be installed, Get Plugins doesn't show it, and Settings shows "Not for this system" if it's there anyway. |
| `provides` | What it adds to the launcher, like `[{ "kind": "mod-store", "api": 1, "store": "my-store", "entry": "store.html" }]` for a mod store. `store` is 3 to 40 lowercase letters, numbers and dashes, `entry` a file in the plugin, and a mod store needs `network` and its `sites`. Only one installed plugin can add each store, and only RecompLauncher's own plugins can add `gamebanana` and `thunderstore`. Settings → Plugins lists it under Mod stores. `[{ "kind": "emulator" }]` is for a plugin that adds a program for the player's own games: Settings → Plugins lists it under Emulators, and with a `program` the launcher downloads that program itself ([below](#a-program-your-plugin-brings)). A kind or `api` this launcher doesn't know is left out. |

The launcher keeps `plugin.json` exactly as you wrote it. A field this launcher doesn't know yet is left alone, so it's still there for a newer launcher that reads it.

## Permissions

| Permission | What the player sees | |
|---|---|---|
| `library.read` | See the games in your Library | Names, folders, play time. |
| `library.add` | Add folders to your Library | Asks the player each time. |
| `network` | Connect to the listed sites | Asks the player the first time for each site. They can allow it once or always. |
| `install` | Download and install add-ons from the listed sites | Mods, texture packs and other add-ons. Asks the player each time, naming the file, the site and where it goes. Shows in Downloads, where the player can cancel it. `.zip`, `.7z` and `.rar`, and on Linux an AppImage, a `.tar.gz` or a `.tar.xz` as a program of its own. All are unpacked for the player. |
| `notify` | Show notifications in the launcher | |

## Talking to the launcher

Load the SDK first. The launcher serves it to every plugin page:

```html
<script src="/_sdk/rl.js"></script>
```

That gives the page an `rl` object. Every call returns a promise:

```js
await rl.library.list();                     // [{ id, name, version, folder, repo, played_secs, last_played }]
await rl.library.addFolder(folder, name);     // asks the player; { id, name }
await rl.library.files(gameId, 'mods');       // what's in a game's folder (or a folder in it): [{ name, folder, size, modified }]
await rl.net.fetch('https://example.com/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                                              // { status, headers, body } (body as text; pass binary: true for base64)
await rl.install.zip('https://example.com/files/hd-textures.zip', 'HD Textures', { game: id, into: 'mods' });
                                              // asks the player, downloads, unpacks into that game's mods folder; { id, name }
await rl.install.zip(url, 'HD Textures', { game: id });
                                              // without into: straight into the game's folder, keeping the zip's folders
await rl.install.zip(url, 'HD Textures', { game: id, headers: { Cookie: 'session=...' } });
                                              // with headers, for a site the player signed in to through your page
await rl.install.zip(url, 'HD Textures', { game: id, sha256: '9f86d081884c7d65…' });
                                              // with the file's SHA-256 (all 64 letters and numbers): another file isn't installed
await rl.install.zip(url, 'Toolkit');         // without game: unpacked into a folder of its own and added to the Library
                                              // (the player sees where and can pick another folder)
await rl.install.zip(url, 'Marble Harbor', { igdb: 1020 });
                                              // the game's number on IGDB: the launcher gets its name, cover and info.
                                              // Also rl.library.addFolder(folder, name, { igdb: 1020 })
await rl.install.zip(url, 'Toolkit', { manifest: 'toolkit.json' });
                                              // with a recomplauncher.json from your plugin's folder, for a program that has none
await rl.install.zip(url, 'Toolkit', { game: id, update: true });
                                              // a new version of a program your plugin installed, in place of the one that's there
await rl.install.prefs();                     // { folder, ask }: where downloads go, and whether the player is asked first
await rl.install.chooseFolder();              // the player picks the folder (the launcher's own window)
await rl.install.setAsk(false);               // stop asking first (the launcher asks the player to confirm)
await rl.openUrl('https://example.com/page'); // in the player's browser; asks first for sites you don't list
await rl.storage.get('key');                  // anything JSON, up to 1 MB per plugin
await rl.storage.set('key', { any: 'value' }); // set to null to remove it
await rl.storage.all();
await rl.notify('Title', 'Text');             // needs notify
await rl.toast('Saved.');                     // only while the player is on your page
await rl.openGame(id);                        // a game's page (needs library.read)
await rl.info();                              // { launcher, os, language, theme }

rl.on('menu', ({ item, game }) => { /* game: { id, name, folder? } */ });
rl.on('game', ({ id, name, state, code, secs }) => { /* a game started ('running') or closed; needs library.read */ });
rl.on('settings', () => { /* the player pressed Settings for your plugin in Settings → Plugins */ });
rl.on('progress', ({ name, phase, done, total, speed }) => { /* your rl.install.zip downloads */ });
                                              // phase: prepare, download, verify, unpack, done, error, cancelled
```

When the player says no, or something fails, the promise rejects with an `Error` whose message says why.

Give `sha256` to `rl.install.zip` whenever you know which file it should be, a pinned version of a tool for example. The launcher checks the download before it unpacks anything. When the file is another one, it's deleted, nothing is installed, and the player is told. Capital or small letters are both fine. A launcher older than 0.95.0-beta.4 leaves `sha256` out and doesn't check, so set `min_launcher` when your plugin counts on it.

Give `manifest` when the program you install has no `recomplauncher.json` of its own. It's the path of a file in your plugin's folder, in the same format a recomp uses ([DEVELOPERS.md](DEVELOPERS.md)). The launcher checks it before it downloads anything and puts it in the program's folder as `recomplauncher.json`, in place of one the download may have. It works only for a program of its own: without `game`, or with `update`.

On Linux the address can also be a `.tar.gz`, a `.tar.xz` or an AppImage, for a program of its own too. A `.tar.gz` or `.tar.xz` is unpacked like the others. The launcher never runs an AppImage as it is: it unpacks it into a plain folder, where the program to start is `AppRun`. A program for both systems lists both:

```json
{ "format": 1, "start": { "program": ["Toolkit.exe", "AppRun"] } }
```

Pick the right download for the player's system with `(await rl.info()).os`. Both need launcher 0.95.0-beta.4.

Give `update: true` with the `id` that `rl.install.zip` gave you when a new version of your program is out. The player is asked, and the new version goes in place of the old one, all of it or none:

```js
const { id } = await rl.install.zip(url, 'Toolkit', { manifest: 'toolkit.json' });
await rl.storage.set('toolkit', { id, version: '1.2' });
// Later, when 1.3 is out:
await rl.install.zip(newUrl, 'Toolkit', { game: id, update: true, manifest: 'toolkit.json' });
```

- **What stays:** the `{data}` folder, files the player put in the program's folder, and everything the Library keeps about it. Files only the old version had are taken away. Keep saves and settings in `{data}`: any other file that the new version also has is replaced.
- **Give `manifest` again** when the program needs one: the old one goes with the old version.
- **Only your own programs:** one that your plugin installed with `rl.install.zip`, while it's closed.
- **The launcher doesn't look for new versions.** Your page does, and keeps which version it installed.

It needs launcher 0.95.0-beta.4. An older one leaves `update` out and treats the download as a mod for that program, so set `min_launcher`.

## A mod store

A plugin with a `mod-store` in `provides` gives a game's Mods tab its list (store API 1). For now the Mods tab shows only the `gamebanana` and `thunderstore` stores, which only RecompLauncher's own plugins can add; another store name installs, but no game shows it yet. The launcher opens the store's `entry` page out of sight the first time a Mods page needs it, one page per plugin for the desktop and Big Picture both. The page goes after two minutes with no question, and when the plugin is turned off, removed or updated. The page answers through `rl.store.serve`:

```js
rl.store.serve({
  list: async ({ game, sort, page, q }) => ({ mods: [row], total }), // one page; sort is 'popular', 'new' or 'liked'
  all: async ({ game }) => ({ mods: [row] }),                        // every mod of the game, for All Stores
  detail: async ({ game, id }) => ({ id, name, author, text, images, icon, page, likes, downloads, files: [file], deps }),
  updates: async ({ game, mods }) => ({ found: { [id]: { version, file } }, failed: [id] }),
});
// row:  { id, name, author, desc, image, page, category, categories, version, likes, downloads, updated }
// file: { id, name, version, size, desc, added, downloads, ok, why, url }
```

- `game` is what the game's `recomplauncher.json` names for your store in `mods.stores`. `updated` and `added` are seconds since 1970.
- `updates` gets up to 50 mods at a time, each `{ id, version }` or `{ id, added }` as the launcher recorded it. List a mod in `failed` when you couldn't tell; the launcher asks again later. A mod in neither has no update.
- `list` and `detail` have 20 seconds to answer, `all` and `updates` 60. The first question after your page opens gets at least 60, whatever it is, the page's start included. The launcher asks one question of each kind at a time.
- The page may only use `rl.net.fetch`, `rl.storage` and `rl.info`. Nobody sees it, so anything that asks the player or opens something fails.
- Addresses (`image`, `icon`, `page`, `images`, a file's `url`) are kept only when they're `https` on your `sites`. Give a picture's final address: the launcher doesn't follow a redirect for one. A file installs only with `ok: true` and such a `url`. The launcher downloads, unpacks and installs it itself; Thunderstore's `deps` are installed with it. A Thunderstore id (and each one in `deps`) is `Owner-Name`, letters, numbers and underscores only; one install takes up to 100 packages, each zip up to 1 GiB. A GameBanana file may be up to 8 GiB.
- To fail, throw an `Error` with a `code`: `http` (with a `status`), `gone`, `bad-game`, `bad-id` or `too-big` (from `all`, when there are too many mods for All Stores). Only the code, the status and a site go back to the launcher, which tells the player in its own words. The message stays in your page's log.
- When `rl.net.fetch` fails because the player hasn't been asked about a site yet, let that error through: the launcher asks the player on the Mods page and asks your page again.

## A program your plugin brings

A plugin of the kind `emulator` can name the program it's for, and the launcher does the rest: it says what downloads before the player installs your plugin, puts the program in the Library under Emulators, and offers its updates. Your plugin needs no page and no code for it.

```json
{
  "id": "example-player",
  "name": "Example Player",
  "version": "1.0.0",
  "permissions": ["install"],
  "sites": ["dl.example.com"],
  "min_launcher": "0.95.0-beta.4",
  "provides": [{
    "kind": "emulator",
    "program": {
      "name": "Example Player",
      "version": "2.4",
      "manifest": "setup.json",
      "no_reports": true,
      "consoles": ["gc", "wii"],
      "about": [{ "title": "Controllers", "text": ["Any controller works as it is."] }],
      "downloads": {
        "windows-x86_64": { "url": "https://dl.example.com/player-2.4.7z", "sha256": "9f86d081884c7d65…", "size": 20186772 },
        "linux-x86_64": { "url": "https://dl.example.com/player-2.4.AppImage", "sha256": "60303ae22b998861…", "size": 96770552 }
      }
    }
  }]
}
```

- **`name`, `version`:** what the player sees, like "Also downloads Example Player 2.4 (19.3 MB) from dl.example.com."
- **`downloads`:** one for each system, named as in `platforms`. Each needs its `url` (https, on one of your `sites`; when that address sends on to another site, list that one too, like `release-assets.githubusercontent.com` for a file on GitHub Releases), the `sha256` of the file and its `size` in bytes. The file is a .zip, .7z or .rar, on Linux also a .tar.gz, a .tar.xz or an AppImage. A plugin with one that's missing or wrong can't be installed.
- **`manifest`:** a recomplauncher.json in your plugin's folder that says how the program is set up, as with `rl.install.zip`. It can have parts a recomp's file can't: [games the player adds](#games-the-player-adds-to-your-program) and [a key more than once](#a-settings-key-more-than-once). A download can name a file of its own, for a system where the program keeps its files somewhere else: `"linux-x86_64": { "url": …, "sha256": …, "size": …, "manifest": "setup-linux.json" }`. Without one it takes the program's.
- **`about`:** short texts for the program's page in the Library, each with a `title` and paragraphs in `text`. They're shown as plain text, and only as you wrote them: the launcher doesn't translate them.
- **`own_downloads`:** `true` when your plugin's page downloads other things too, with `rl.install.zip`, like `"own_downloads": true` beside `name`. The player is then told that it downloads add-ons. Without it the player is told only of the program, and `rl.install.zip` is refused.
- **`no_reports`:** `true` when nobody takes reports about the program from RecompLauncher's players. The launcher then shows no report buttons for it, or for games played with it: after a crash the player sees what happened and the log, and can copy both. Without it, or with `false`, the buttons are there.
- **`consoles`:** the consoles the program plays, by the names in brackets in the first column of [the scanner's table](GAME-SCANNER.md#what-it-finds-for-each-console), like `"consoles": ["ps2"]`. Add Games then lists only the games for these, and the ones whose console isn't known. Many consoles have `.iso` and `.chd` files, so without `consoles` the list has every game with a file type the program opens. A name the launcher doesn't know is left out.

The program downloads only when the player presses something that says so: Install or Update at your plugin, or the program's own button in Settings → Plugins and on its page. For a new version, change `version` and `downloads` in a new version of your plugin. When your plugin updates on its own, the program waits for its Update button. When the player uninstalls your plugin, the program stays in the Library.

A launcher older than 0.95.0-beta.4 installs the plugin without its program, so set `min_launcher`.

### Files your program needs

A program that needs files of the player's own, like an emulator that needs a BIOS, asks for them with `inputs` in its `manifest` ([SETUP-INPUTS.md](SETUP-INPUTS.md)). Its page then has Easy Setup, where the player picks them:

```json
{
  "format": 1,
  "start": { "program": ["player.exe"] },
  "inputs": [{
    "id": "bios",
    "label": "BIOS",
    "help": "The BIOS from your own console.",
    "role": "other",
    "formats": [{ "type": "file", "extensions": ["bin"] }]
  }],
  "config": [{ "format": "ini", "file": [{ "path": "{data}/player.ini" }], "always": { "BIOS/Path": "{input:bios}" } }],
  "player_games": { "types": ["iso"], "args": ["{game}"] }
}
```

- **A file it can't do without:** the page starts with Easy Setup. Add Games and Run come once the file is picked.
- **A file only some games need:** add `"optional": true`. Run and Add Games are there at once, and the player picks the file under Setup Options.
- **One setup for all its games:** the games the player adds have no setup of their own. Play on one of them opens your program's setup while a file is missing.
- **Give it the path where you can**, as above, so the file stays where the player has it. With `always`, a file picked in the setup is used at every start, also one changed later. While none is picked, a file the player chose in your program itself stays.
- **A file put in your program's folder** with `into` or `destination` is left out of save copies and cloud saves, also when it's in one of your `saves` folders. Files with role `game` or `disc` are not: a folder of those can hold a save.
- **Say what the file is, never where to get it.** Don't link to it, and don't name a site or a search.

### Games the player adds to your program

With `player_games` in your program's `manifest`, its page has Add Games. It lists the games in the player's ROM folders that your program opens. The player ticks the ones they want, or picks a file by hand, and each one becomes a game with its own tile, play time and saves. Your program keeps its own tile beside them. The launcher never moves, copies or deletes the player's files. Only the program your plugin brings with `program` can have it: in a recomp's file it's left out.

```json
"start": { "program": ["player.exe"], "args": ["--data", "{data}"] },
"player_games": {
  "types": ["iso"],
  "args": ["--play", "{game}", "--card={data}/cards/{game_id}"],
  "saves": ["{data}/cards/{game_id}"]
}
```

- **`types`:** the file types your program opens. For games that are a folder, give the whole name of the file inside that starts one: `["iso", "eboot.bin"]` takes every `.iso` and only the `.bin` files called `eboot.bin`, in any letter case. Such a game goes by its folder, and `{game}` is still the file. A game on several discs is one game in the list, and `{game}` is its first disc: your program should ask for the next one itself. With `m3u` in `types` it gets the list of discs when the player has one.
- **`args`:** added after `start.args` when one of these games is played. One of them has to hold `{game}`, the player's file, or `{game_id}`, for a program that starts its installed games by their ID: `["--run", "{game_id}"]`. When your program is opened by itself, none of them are added. A player who skips Easy Setup gets them too, but not `start.args` or `config`: `args` alone should be enough to start the game.
- **`saves`:** where each game keeps its own saves, as [`saves`](DEVELOPERS.md#saves) but with `{game_id}` in the path. A slash at the end means the same there. Without `saves` here, the games share your program's `saves`.

`{game_id}` is 1 to 16 of `a-z` and `0-9`: the ID on the disc or cartridge when the launcher can read it, else one made from the file's name. It's the same on every PC and when the player adds the game again, so their saves are found. Two files with the same ID can't both have it: the one added second goes by its file's name. A program that gets only `{game_id}` can be given such a made-up one: have it say that it doesn't know the game.

A program that takes the save place from its settings file gets it in `config`. A value with `{game_id}` is written when one of these games starts, and left as it is when your program is opened by itself:

```json
"config": [{ "format": "ini", "file": [{ "path": "{data}/player.ini" }], "always": { "Cards/Slot1": "{game_id}.card" } }]
```

### A settings key more than once

Some programs read an INI key once for each line that has it, like a button with a key and a controller input. In `new` of an INI file in your program's `manifest`, give a list and each entry gets its own line:

```json
"new": { "Pad1/Up": ["Keyboard/Up", "SDL-0/DPadUp"] }
```

In another kind of file the key is left out. A recomp's file can't have a list there.

## Games your plugin adds

A game added with `rl.library.addFolder`, or with `rl.install.zip` without `game`, shows your plugin's icon and name on its cover and its page, and Library > From Plugins lists it. Both come from `icon` and `name` in your plugin.json. The launcher keeps them with the game, so they stay when your plugin is off or uninstalled, and a plugin can't set or change them. A plugin without an `icon` gets the launcher's own plugin icon.

- **It's a game of its own.** It's never matched to a game in the Catalog and gets no updates from there.
- **Its name, cover and info** come from IGDB when you give the game's number there: `{ igdb: 1020 }`. The number is on the game's IGDB page. The launcher asks recomplauncher.com once per game and keeps the answer. Offline or busy, the game works without it and the launcher asks again at its next start. A cover the player picked is never replaced. Until the answer comes, and for a number IGDB doesn't know, the game has the name you gave.
- **Easy Setup and Play** follow the `recomplauncher.json` in the game's folder, the same file a recomp puts in its release ([DEVELOPERS.md](DEVELOPERS.md)). Put it in the zip, or give it with `manifest`.
- **A folder that's in the Library already** stays the entry it is, with its own name.
- **Uninstalling keeps the folder** unless the player turns on deleting it. That's offered only for a folder `rl.install.zip` made in one of the launcher's own game folders.

## The rules a plugin page runs under

- It runs in a sandboxed frame with an origin of its own. It can't reach the launcher's page, its settings, the player's sign-in or their files.
- Requests and downloads go only to the sites you listed, redirects included. Headers you set (a sign-in cookie for your own site, say) go only to those sites, and the launcher's own sign-in never goes along.
- It can load its own files only. `fetch`, `XMLHttpRequest`, WebSockets, outside images and scripts are all blocked. Use `rl.net.fetch` for the sites you listed.
- No pop-up windows, `alert` or new tabs.
- The player can turn every plugin off at once in Settings → Plugins.

## Packing it

Zip the folder's contents (with `plugin.json` at the top) and rename the file to `.rlplugin`:

```
cd my-plugin
zip -r ../my-plugin.rlplugin .
```

On Windows, select the files, then right-click → Send to → Compressed (zipped) folder, and rename the `.zip` to `.rlplugin`.

A plugin can be up to 64 MB unpacked.

## Get Plugins

Settings → Plugins → Get Plugins lists RecompLauncher's own plugins, the ones in [`plugins/`](../plugins) on the main branch. recomplauncher.com builds each into a zip when its version goes up, Ruben signs the zips and the list, and the launcher installs only what a signed list names, after checking each zip's size, SHA-256 and signature. A plugin in `plugins/` or in the signed list can't be installed from a file (so a file can't pose as one with a higher version that hides the real one's updates), and the sites it lists are allowed when it's installed (Get Plugins showed them first). A plugin installed from Get Plugins starts on, and so does one from a file once the player confirms it, unless every plugin is turned off. An update keeps it on or off, and allows only the sites it adds, so a site the player took back stays taken back.

- **Pulled versions.** `plugins/pulled.json` takes a version back with a reason. A launcher that has it turns it off once and shows the reason; the player can turn it on again. The update that replaces it turns the plugin back on when it was on before the pull and the player hasn't used its switch since.
- **Automatic updates.** Update Plugins Automatically in Settings → Plugins, off at first. With it on, a new version in the signed list goes in on its own, through the same checks as the Update button, and the plugin stays on or off as it was. One that asks for a permission or a site the installed version doesn't have waits for the player to press Update. A plugin in use (its page is open, its mod store is answering, or it's downloading something) is updated once its page is closed, or the next time the list is read. A plugin the signed list doesn't name never updates on its own.
- **Default plugins.** `plugins/default.json` lists plugins every launcher installs and turns on once, the first time a signed list marks them. A player who turns one off or removes it keeps it that way. Default is only for RecompLauncher's own plugins, never outside ones, and the list is empty until one of ours needs it. Once plugins from outside the team are listed, the list will mark which are the team's (from where they come from in the repository, never from a `plugin.json` author), and `default` will count only on those.
- **Expiry.** A list is good for 30 days, and a new one is signed before then. If a list runs out anyway, installed plugins keep working, and a version it pulled still turns off; only Get Plugins and updates wait for a new one.

See [`plugins/README.md`](../plugins/README.md) for the files in that folder.

## Testing

Most of a plugin can be built and tried in a browser first, with a stand-in `rl` object. Then install it from Settings → Plugins. Install the file again after a change: it updates in place and keeps its settings.
