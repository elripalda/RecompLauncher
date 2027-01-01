# Named Easy Setup inputs and keys

This extension to format 1 lets a project ask for multiple discs, required updates and optional
DLC as separate named inputs. Easy Setup shows them in steps: **Game** (**Discs** when there are
several) with the required files and keys, **Add-ons** with the optional ones, and
**Extras** with `prepare.options` and NVIDIA DLSS. A step with nothing in it isn't shown, so four
discs and three DLC files are two pages, and a game that needs one file is one. Each file is a row
(or, when the game needs just one, a box) with its buttons on it; a file found or kept from before
shows there with a tag saying so. The disc artwork and two-column layout are kept; on smaller
windows the artwork sits above. Preparation starts only from Set Up, once every required input is
selected. Desktop and Big Picture draw the same steps (`ui/setup-steps.js`).

Named inputs are the one way to ask for files. **The top-level `game` field is deprecated** (still
read until RecompLauncher 1.0, as the input `game`); **the input named `game` is the new way.** The
player's copy is shown as the big box, and everything else is a row under it. Pass each one with
`{input:id}`. Names refer to input IDs, not shared-resource names.

Which input for which file:

1. **A game that is one file (or one folder):** one input, `"id": "game"`, `"role": "game"` (the
   default), passed as `{input:game}`.
2. **A game on several discs:** every disc has `"role": "disc"`, ids `disc1` to `discN`, labels
   `Disc 1` to `Disc N`, and no input has role `game`. The launcher makes Disc 1 the copy box by
   itself. Give every disc a `check`. Not every disc as role `game`: only the first would be the
   copy box, and the Discs step, the "Insert your discs" heading and the "N of N discs selected"
   count all go by role `disc`.
3. **DLC:** `"role": "dlc"`, `"optional": true`, one input per package (`dlc1`, `dlc2`, ...).
4. **An update:** `"role": "update"`, usually with `into` and `name`.
5. **Keys:** `"role": "key"` with `"formats": [{"type": "file", "extensions": ["keys"]}]`, one input
   per file (`prod.keys` and `title.keys` are two rows). The player picks it for this game, like
   any other file; nothing is kept for every game. Name it in `requires` on the formats that need
   it, so only those ask for it (see below). The Wii U common key is the one key still `shared`.
6. **A folder input only when the copy is a folder** (an extracted PS3 game, a Switch game's
   `exefs` and `romfs`); never a folder of discs or DLC. One file per input, one argument per
   file, the flag and the file together (`--disc2={input:disc2}`).
7. **One other file or folder only your project needs** (a console's firmware folder your setup
   reads for one format of the game): `"role": "other"`, passed unchecked; your setup checks it.
   Never the game, a disc, DLC, an update or keys. See
   [below](#a-file-or-folder-only-your-project-needs-role-other).

## Scope constraint for maintainers and coding agents

**The launcher never manages BIOS or firmware.** It never fetches, stores across games, checks,
unpacks or hashes a BIOS image, a firmware bundle, fonts or system libraries. A project that needs
one such file or folder may ask the player for it with [role `other`](#a-file-or-folder-only-your-project-needs-role-other):
the launcher passes the path the player picked to that project's setup, remembers it for that game
only, and leaves every check to the project.

The shared types stay closed: `wiiu.common-key` and `nvidia.dlss`. The runtime and JSON schema use
a closed allowlist. Switch `prod.keys` and `title.keys` stopped being shared (maintainer's
decision, 2026-12-02): they're a file input per game. The schema no longer accepts
`switch.prod-keys` and `switch.title-keys` ([older files](#keys-only-for-xcinsp-never-inferred-from-the-extension)).
The launcher has no emulator profiles of its own: a plugin can bring an emulator with its
`recomplauncher.json` ([PLUGINS.md](PLUGINS.md#a-program-your-plugin-brings)). Such an emulator may ask
for the files it needs in Easy Setup, a BIOS, firmware or keys included (maintainer's decision,
2026-12-31). The player picks each one. The launcher never looks for them, links to them, names a place
to get them, or puts them in a backup, a cloud save, a log or a report.

Switch 2 key compatibility and provider/cloud sync are out of scope. Adding any
shared type, or any other automatic download, requires a separate explicit user/maintainer
decision; research notes are not authorization to implement their other findings.

`nvidia.dlss` is that decision, made by the maintainer for NVIDIA DLSS only (Beta 37): the one
shared type the launcher downloads itself, from NVIDIA's own GitHub. No other NVIDIA files
(Streamline, frame generation, ray reconstruction).

**Multidisc content hashing is deferred.** The launcher checks that the declared files/folders
exist and match their accepted format, and refuses assigning the same path to two named slots.
Where the disc image says which disc it is, the launcher reads that number and puts each disc in
the box with the same number (`disc1` to `discN`): an Xbox 360 disc's `default.xex` (its disc
number and disc count) and a GameCube disc's header (byte 6, counted from 0). Easy Setup fills
each box with the disc found for it, and turns away a disc picked for another disc's box ("This
is Disc 4. This box needs Disc 1."). All discs of such a set share one game ID, so the number is
what tells them apart. A disc that doesn't say its number (PlayStation discs, which have an ID
per disc instead) is checked by its `check` as before. Nothing in `recomplauncher.json` changes
for this. The launcher still doesn't verify regions/revisions, or mark a multidisc set as a
verified dump. Labels come from the manifest and the player's choices.
The project's prepare program must perform its own content validation. An input with `dumps` is
read whole and compared by CRC32 (see below); nothing else is.

## Keys, only for XCI/NSP: never inferred from the extension

Recomps for either Switch console take a `.nup` first, and for a Switch NSP or XCI, ask for keys,
through `requires`. `.nup` is the preferred format on both Switch consoles: one file can hold the
base game with its update and DLC ([An update or DLC in the player's .nup](#an-update-or-dlc-in-the-players-nup)),
it's unencrypted so no keys are needed, and a player makes one from their own extracted
exefs/romfs folder or Switch XCI/NSP with the tools in [DEVELOPERS.md](DEVELOPERS.md#the-basics):

```json
{
  "format": 1,
  "inputs": [
    {
      "id": "game",
      "label": "Your game (.nup, or .xci/.nsp with keys)",
      "formats": [
        {"type": "file", "extensions": ["nup"]},
        {"type": "file", "extensions": ["xci", "nsp"], "requires": ["prod", "title"]}
      ]
    },
    {"id": "prod", "label": "Your Switch's prod.keys", "role": "key",
     "formats": [{"type": "file", "extensions": ["keys"]}]},
    {"id": "title", "label": "Your Switch's title.keys", "role": "key",
     "formats": [{"type": "file", "extensions": ["keys"]}]}
  ],
  "prepare": {"program": ["setup.exe"],
    "args": ["--game={input:game}", "--prod-keys={input:prod}", "--title-keys={input:title}"]}
}
```

This is an illustrative integration: use arguments that the actual project supports.

- Picking a .nup does not ask for keys, and their arguments are left out.
- Picking an XCI/NSP asks for `prod` and `title` because **this profile explicitly declared the
  dependency**. An XCI/NSP format without `requires` never asks for keys.
- A key is a file the player picks for this game, kept in that game's `setup_inputs` like any
  other pick. Another game that needs keys asks for them again: nothing is kept or reused across
  games. If the file is moved or deleted, it's asked for again.
- If your recomp can read `.nsz` and `.xcz` (compressed NSP and XCI), add them to the same format:
  `"extensions": ["xci", "nsp", "xcz", "nsz"]`. A game that lists only `xci` and `nsp` isn't offered
  them.
- An input no format's `requires` names is always shown.
- File extension rules must not overlap.
- **Older files:** the schema no longer accepts `{"role": "key", "shared": "switch.prod-keys"}`
  (or `"switch.title-keys"`). Launchers still read it in files that are out already, as exactly
  this input: a `.keys` file picked for that game, which `requires` can name. Change it to the
  form above in your next release.

The NSP container's name/extension does not establish encryption state. `prod.keys` is a keyset,
not a universal guarantee of successful decryption. Some packages need title rights from a ticket
or `title.keys`. The project decides what its reader needs and validates generation, rights ID,
game version and supported package layout. The launcher doesn't read a Switch keys file at all.
A prepare failure remains a failure, preserves selected inputs, and allows changing the key file
before retrying. No guessed firmware-version database or automatic title-key extraction is added.

## `requires`: an input shown only for some files

A format's `requires` lists inputs of this profile that are shown only while a file of that format
is picked. It isn't only for keys: it can name **any input**, of any role, required or optional,
and any input's formats can use it, not only the game's.

- A row a format names is shown while a file of that format is picked in a row that's shown
  itself. A required one then holds Set Up until it's picked, like any required row. An optional
  one shows in Add-ons.
- `requires` only shows rows. It never picks a file and never blocks anything except through the
  row it shows. A file left picked in a row that isn't shown any more is not passed, and asks for
  nothing.
- An input can't require itself, directly or through others (A requires B requires A): the
  launcher refuses the file. A name that isn't an input of this profile is refused too, and so is
  the game's copy (the copy box, or Disc 1): it's picked first, so it can't wait for another row.

A title update only an XCI needs (a .nup holds it), and DLC offered only with an XCI:

```json
{"id": "game", "label": "Your game (.nup or .xci)",
 "formats": [{"type": "file", "extensions": ["nup"]},
             {"type": "file", "extensions": ["xci"], "requires": ["update", "dlc", "prod"]}]},
{"id": "update", "label": "The update (.nsp)", "role": "update",
 "formats": [{"type": "file", "extensions": ["nsp"]}]},
{"id": "dlc", "label": "The DLC (.nsp)", "role": "dlc", "optional": true,
 "formats": [{"type": "file", "extensions": ["nsp"]}]}
```

An optional input can ask for the keys too. Here a player with a .nup sees prod.keys only once they
add DLC that is an encrypted .nsp; DLC already unpacked to a folder needs none:

```json
{"id": "dlc", "label": "The DLC (optional)", "role": "dlc", "optional": true,
 "formats": [{"type": "folder"},
             {"type": "file", "extensions": ["nsp"], "requires": ["prod"]}]}
```

An optional input whose role or shared type the launcher doesn't know (from a newer SDK) is skipped
and taken out of every format's `requires`, so the rest of the file still loads. Launchers from
before this change refuse a file whose `requires` names anything but a required key.

## A file or folder only your project needs (role `other`)

Some setups need one more thing from the player's console that isn't the game: a firmware folder
to read fonts from, say, and only for one format of the game. Ask for it with `"role": "other"`:

```json
{
  "format": 1,
  "inputs": [
    {
      "id": "game",
      "label": "Your game (.nup, or .xci/.nsp with keys)",
      "formats": [
        {"type": "file", "extensions": ["nup"]},
        {"type": "file", "extensions": ["xci"], "requires": ["keys"]},
        {"type": "file", "extensions": ["nsp"], "requires": ["keys", "firmware"]}
      ]
    },
    {"id": "keys", "label": "prod.keys from your own Nintendo Switch", "role": "key",
     "formats": [{"type": "file", "extensions": ["keys"]}]},
    {
      "id": "firmware",
      "label": "Your Switch's firmware folder",
      "help": "The folder of .nca files you dumped from your own console. Only an NSP needs it.",
      "role": "other",
      "formats": [{"type": "folder"}]
    }
  ],
  "prepare": {
    "program": ["setup.exe"],
    "args": ["--game={input:game}", "--keys={input:keys}", "--firmware={input:firmware}"]
  }
}
```

- `label` says what to choose; `help` (optional, any input) is a line under it: where the player
  finds it, what it's for. Both are shown as written.
- `formats`: `{"type": "file", "extensions": [...]}`, `{"type": "folder"}`, or both for either.
  The launcher checks only that it's there and is that kind (and extension). It never reads,
  unpacks, hashes or compares it: no `check`, `dumps`, `extract`, `sha256` or `contains`. Its
  own formats can name `requires`, like any input's. It isn't a shared type: it's kept for this
  game only.
- **Shown only when needed:** a format's [`requires`](#requires-an-input-shown-only-for-some-files)
  can name it. Above, the firmware row shows only while an NSP is picked (in the box too,
  before Set Up); with an XCI or a `.nup` it isn't asked for and `--firmware=...` is left out. A
  `.nup` needs no keys either, so it asks for nothing more. Launchers from
  before role `other` refuse a file with a required one, and one that names an optional one in
  `requires`.
- A required one holds Set Up until it's chosen; an optional one (`"optional": true`) sits in
  Add-ons. It's a row on the setup screen (desktop and Big Picture) and on Before you play.
- Pass it as one argument with its flag, `--firmware={input:firmware}`: left out when it's empty.
- Remembered with the game's other picks (`setup_inputs`): updates and the build after one don't ask
  again. Moved or deleted since, it's asked for again the way any other file is, unless the game
  is built and its `start` doesn't name it. With `prepare.keeps_copy` and the copy gone, one
  deleted since isn't asked for either: your step builds from what it kept.
- **Your setup checks it.** The launcher hands it over unchecked, so a wrong file or folder is
  yours to refuse: print `wrong-input <id> <reason>` and exit with a code other than 0 (below).

Use it for one file or folder your project needs that no other role covers. **Never** for the
game itself, a disc, DLC or an update (`game`, `disc`, `dlc`, `update`), nor for keys (role `key`):
those have their own roles, checks and steps. And never to have the launcher fetch or keep
anything for several games: that's a shared type, and the list is closed.

### Saying which file is wrong

A setup step that finds one of its files wrong prints, before it exits with a code other than 0:

```sh
echo "wrong-input firmware No .nca files in that folder. Choose the folder you dumped from your Switch."
exit 1
```

`<id>` is the input's id, the rest of the line the reason, in words a player can act on. Easy
Setup goes back to that row, marks it wrong with your reason (a plain one when you give none),
keeps every other pick, and lets the player choose again. The refused file leaves the row: setup
waits until the player chooses another, or removes it when the input is optional. The row already
names the refused file (its whole path on hover), so the reason needn't repeat the path; say what
the file is and which one to choose instead. It works for any input the player picks
(the copy, a disc, DLC, an update or role `other`), never for a shared key. Without the line, or
with an id the manifest doesn't have, the failure shows as any other: the step's last lines. A
step that exits with 0 is set up, whatever it printed.

## Four discs and three optional DLC files

See [the complete example](examples/multidisc-inputs.json). Declare one input for each disc with
`role: "disc"`, and one for each DLC with `role: "dlc", "optional": true`. Required is the default.
`label` should say exactly which disc/version/content to choose. A `file` format may list accepted
extensions without a leading dot; an empty list accepts any regular file. A `folder` format accepts
a selected existing folder and cannot declare extensions or an installation destination.

**One file per input, one argument per file.** Each disc image and each DLC package is an input of
its own and reaches the game through an argument of its own: `--disc1={input:disc1}`,
`--disc2={input:disc2}`, `--dlc1={input:dlc1}`. Never ask for a folder of discs or DLC and pass the
folder. A `folder` format is only for a copy that is a folder: an extracted PS3 game, or a Switch
game's `exefs` and `romfs`.

You can pass every selected path to `prepare.args`, `start.args`, `start.env`, or a game's
`games[].args` using `{input:id}`.
Paths remain separate command arguments (no shell string concatenation). For optional or
conditional arguments, **put the flag and token in the same argument**, e.g.
`"--dlc={input:dlc-one}"`. An entire argument/environment value containing an unavailable input
token is omitted. Do not use separate `"--dlc", "{input:dlc-one}"` arguments for optional inputs;
the dangling flag could consume another argument. Required inputs can use separate flag/value
arguments. Unknown placeholder IDs are configuration errors. When one game of several is played,
the other games' inputs aren't unknown: their arguments are left out, so only that game's
`"--rom={input:rom-blue}"` reaches the command line.

## Checking, placing and unpacking a file

An input can say how to tell it's the right game, and where the launcher puts it. These are the
options `game` had, so anything `game` did, an input does too:

```json
{
  "format": 1,
  "inputs": [
    {
      "id": "game",
      "label": "Your PS2 disc image (.iso) of the USA release",
      "formats": [{"type": "file"}, {"type": "folder"}],
      "check": {"iso9660": "SLUS_206.51"},
      "dumps": [{"name": "USA", "crc32": "0011aabb", "size": 4700372992}],
      "into": "game",
      "contains": ["SYSTEM.CNF"],
      "extract": "iso9660"
    },
    {
      "id": "update", "label": "Your title update (TU 1.03)", "role": "update",
      "formats": [{"type": "file"}], "into": "game/Content", "name": "tu00000003.bin"
    }
  ],
  "start": {"program": ["game.exe"], "args": ["--game_data_root={input:game}"]}
}
```

- `check` (`file`, `iso9660`, `xdvdfs`, `nup_build_id`, `ids`): checked when the player picks it;
  another game's copy is refused with a plain reason. Never again on Play.
- `dumps`: known good dumps (CRC32). Only an input with these is read whole on setup; any other
  is checked by its shape and `check` only. A `.cue`, `.gdi` or `.m3u` copy is read through its
  data tracks, in disc order: `size` and `crc32` are theirs (Redump's values for a disc with one
  data track, kept as one `.bin` per track). When data and music share one `.bin`, the whole file
  counts, so give such a copy an entry of its own
  ([`dumps`](DEVELOPERS.md#dumps-known-good-copies)). A `check.file`, `xdvdfs` or `iso9660` alone
  only says a file is there, not which game it is, so add the game's ID too. See
  [IDs for each console](DEVELOPERS.md#ids-for-each-console).
- `into` and `name`: placed in that folder of your release before each start (links, or a copy on
  another drive). `contains` lists what the folder must hold; files the player already put there
  count as picked. Use `destination` instead for a file the launcher copies in and keeps.
- `extract`: a disc image unpacked on setup into `into` (or `game-files`): `xdvdfs` (Xbox, Xbox
  360) or `iso9660` (PS2, PSP).
- With role `update`, `sha256` (the one known file) or `name` checks the file when it's picked.

For an installed Mac game, give the game input one folder format and a list of its bundle IDs.
The player can pick the `.app` or the folder directly containing it, when only one app matches:

```json
{
  "id": "game",
  "role": "game",
  "label": "Your installed Mac game",
  "formats": [{"type": "folder"}],
  "check": {"mac_bundle_ids": ["com.example.macgame"]}
}
```

The check reads `CFBundleIdentifier` from `Contents/Info.plist` inside the app. It requires an
exact, case-sensitive match. The project still checks versions, executable architecture and data
files it needs in its own setup or start program.

A field the launcher doesn't know is ignored, so an input written for a newer launcher still reads.

## An update or DLC in the player's .nup

A `.nup`, for a game on either Switch console, can hold the base game together with its update
and DLC. When your game input accepts .nup and the player's .nup holds the update or DLC, those
rows show as included and their `{input:...}` arguments are left out: your setup reads them from
the .nup. You write nothing extra for this:

```json
{
  "inputs": [
    { "id": "game", "label": "Your game (.nup, or .nsp with keys)",
      "formats": [{ "type": "file", "extensions": ["nup"] },
                  { "type": "file", "extensions": ["nsp"], "requires": ["keys"] }] },
    { "id": "update", "label": "Game update 2.0.0 or newer (.nsp)", "role": "update", "optional": true,
      "formats": [{ "type": "file", "extensions": ["nsp"], "requires": ["keys"] }] },
    { "id": "dlc", "label": "The DLC (.nsp)", "role": "dlc", "optional": true,
      "formats": [{ "type": "file", "extensions": ["nsp"], "requires": ["keys"] }] },
    { "id": "keys", "label": "Your Switch's prod.keys", "role": "key",
      "formats": [{ "type": "file", "extensions": ["keys"] }] }
  ],
  "prepare": { "program": ["setup.exe"],
    "args": ["--game={input:game}", "--update={input:update}", "--dlc={input:dlc}"] }
}
```

- "Accepts .nup" means a `file` format that lists `nup`, or `check.nup_build_id` on the game input.
  An .nsp, an .xci or a folder never fills these rows.
- The launcher reads only the .nup's title table (no keys, nothing extracted): an update is the
  base game's id at a higher version (or the id with `0x800`), DLC are ids in the game's add-on
  range (the base id plus `0x1000`).
- The update row says "Update included in your .nup", with no version. The table's version is a
  title version (393216), not the one players know (2.0.2), so it only goes in the launcher's log,
  and it's never matched against the update your label names. If you need one exact
  update, give the game input `check.nup_build_id` (the build the update makes) or let your setup
  step check it.
- The DLC row says "DLC included in your .nup", without naming the DLC. With several DLC rows,
  they're all included only when the .nup holds at least as many DLC titles as you have DLC rows;
  with fewer, none are, since the table doesn't say which is which.
- A row the launcher places or checks against one file (`into`, `destination`, `name`, `sha256`)
  is never included: the game reads that file, not the .nup.
- **A required update the .nup holds doesn't hold Set Up back**, and `--update={input:update}` is
  left out as for an empty optional input. So a setup step that takes a .nup must read the update
  and DLC from it when their arguments aren't there, and fail with a plain message if what it
  needs isn't in it either. Your setup step stays the final check.
- The player can still choose a file for an included row; that file is used and passed instead.

## File placement

Use `destination`, e.g. `"keys/prod.keys"` or `"content/disc1.iso"`, only when the project requires
a file in its installation. Tokens still refer to the selected source file. Paths cannot be
absolute, contain `..`, use placeholders, or traverse a symlink/junction outside the install.
Destinations must be unique. Existing unmanaged files are not overwritten. Managed copies are
reapplied before launch and after a setup/update. Removing optional content removes its managed
delivery copy on the next setup. Folders are passed by path; recursive folder staging is not part
of this extension.

Game files can be hard-linked (copied across volumes). Keys are always separate private copies,
never hard-linked to the user's original (or, for the Wii U common key, the central master). Prefer a path argument
when a project supports it. No keys are staged into unrelated emulator directories, arbitrary
user folders or beside game packages outside the install.

## NVIDIA DLSS (`nvidia.dlss`)

NVIDIA's `nvngx_dlss.dll` isn't open source, so some recomps support DLSS but can't ship it. A
recomp asks for it once; the player provides nothing:

```json
{
  "inputs": [
    { "id": "dlss", "label": "NVIDIA DLSS", "role": "runtime", "shared": "nvidia.dlss",
      "optional": true, "destination": "nvngx_dlss.dll" }
  ]
}
```

- Role `runtime` (a file the launcher fetches itself) only, no `formats`, once per profile. Unlike
  the keys it may be optional. Leave `destination` out and pass `"--dlss={input:dlss}"` in
  `start.args` to get its path instead.
- Only on Windows or Linux (Proton) with an NVIDIA RTX card. Everywhere else the row isn't shown
  and `{input:dlss}` arguments are left out, as for any optional input that isn't there.
- recomplauncher.com/launcher/dlss.json names the version; the file is downloaded only from
  `raw.githubusercontent.com/NVIDIA/` or `github.com/NVIDIA/`, checked for its size and signature
  (NVIDIA Corporation), and kept once in `shared-runtime/nvidia.dlss/<version>/`. Each game gets
  its own managed copy. A file the game's release ships itself is never replaced.
- Easy Setup shows it on the Extras step ("Downloaded from NVIDIA"), with a switch the player can
  turn off per game. A failed download never stops setup: the game plays without DLSS.
- First in RecompLauncher 0.90 Beta 37. From that version, an **optional** input with a shared
  type or role the launcher doesn't know is skipped (its `{input:...}` arguments left out) instead
  of failing, so future shared types don't break launchers. A required one still fails.

## Persistence, replacement and privacy

The files the player picked live in the installed entry's `setup_inputs`, by input id. What
Easy Setup keeps once a setup has worked is those picks and the release it finished on. Picks made
on the setup screen wait there until a setup with them works: closing it without one leaves the
game as it was. Files are checked when they're picked, never again on Play.

A game with a setup step (or a disc the launcher unpacks) is set up while the release it finished
on is the one installed. A new release (or going back to an older one) runs the setup again before
it plays; reinstalling the same one doesn't. Picking another file runs it again too. A game without
a setup step is set up once its required files are picked: Play puts them where the game reads them
each time. When the step's output lives in the game's folder, list it in `prepare.done`; if an
update takes it away, Play asks for setup again instead of starting without it. A built game
needs only the files its `start` reads (or that are placed in its folder); the rest may be moved
or deleted. Keep source files available after setup if a project reads them at runtime.

Switch keys are picks of that game like any other file. The Wii U common key is the one shared
key: a new one is used by each game at its next setup (picking it never sets another game up
again), and it lives under the launcher's private `shared-keys/wiiu.common-key/` directory. It is
not an account credential and does not use the RecompLauncher account token slot. Replacing it is
blocked while any game/setup is running. Remove Shared Keys explains its cross-project effect
and removes the managed master plus identifiable managed delivery copies. User originals stay.
Switch keys a launcher before 2026-12-02 copied into `shared-keys/switch.prod-keys/` and
`shared-keys/switch.title-keys/` are no longer read; the player picks the file again per game.

A file named `prod.keys`, `title.keys` or `common.key` in a game's folder is never save data,
whoever put it there.

Managed inputs are excluded from save/cloud snapshots and update backups, and so are files that
`into` put in the game's folder, except the game and its discs (role `game` or `disc`): a folder of
those can hold a save the game goes on writing to. Key contents never
appear in launcher diagnostics. Inputs delivered by path stay outside game saves. Game-side
code runs as the user and can read any path it receives: this feature is file management, not an
application sandbox or trust certification.

## Validation

Run `cargo test --manifest-path src-tauri/Cargo.toml --lib inputs::tests` for the named-input backend
and `node --test tests/setup-inputs.test.cjs tests/setup-steps.test.cjs tests/setup-other-input.test.cjs`
for UI requirements, disclosure, and escaping checks. For visual review, run `node tests/preview-server.cjs` and open
`http://127.0.0.1:4783/tests/setup-steps-preview.html` (add `?tv` for Big Picture): every step of
several cases, from one file to four discs with DLC, keys and a required option. The preview uses
simulated selections and never imports files or runs preparation. Its game/DLC labels are fixtures,
not a supported integration manifest.

- Maximum 32 inputs, unique IDs, nonempty labels and one declaration per shared type.
- Shared type/role and accepted formats validated by backend and documented in the JSON schema.
- A multidisc set makes no verified-dump claim; each disc with `dumps` is checked on its own.
- Test required slots, optional slots, conditional keys, keys asked again per game, the shared
  Wii U key's reuse/replacement/removal, retry/cancel,
  paths with spaces, safe destination placement, update persistence and backup exclusions.
- Keep desktop and Big Picture requirements identical. Managing, fetching or checking BIOS or
  firmware, or content hashing as a convenience, would violate the scope above.
