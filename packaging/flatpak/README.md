# Flatpak / Flathub

App ID: `com.recomplauncher.RecompLauncher` (Flathub verifies it through recomplauncher.com).
The Tauri identifier stays `com.recomplauncher.app`, so other platforms keep their data folders.

## Build locally

The manifest builds the checkout it sits in, and everything it needs is in git: Flathub's
shared-modules as a submodule, and every crate in `cargo-sources.json`. So a clone builds with
flatpak-builder alone:

```bash
git clone --recurse-submodules https://github.com/elripalda/RecompLauncher   # or: git submodule update --init
flatpak install flathub org.gnome.Platform//51 org.gnome.Sdk//51 org.freedesktop.Sdk.Extension.rust-stable//26.08
cd RecompLauncher/packaging/flatpak
flatpak-builder --user --install --force-clean build com.recomplauncher.RecompLauncher.yml
flatpak run com.recomplauncher.RecompLauncher
```

When `src-tauri/Cargo.lock` changes, make the crate list again and commit it with the lockfile
(the Flatpak workflow fails while it's behind):

```bash
curl -O https://raw.githubusercontent.com/flatpak/flatpak-builder-tools/9d86d336a39b9af38b86f114b6ce5820fe260f91/cargo/flatpak-cargo-generator.py
python3 flatpak-cargo-generator.py src-tauri/Cargo.lock -o packaging/flatpak/cargo-sources.json
```

## Arc Forge

[Arc Forge](https://forge.arcstore.net) builds a Flatpak from a Git repo: it clones the repo with its
submodules and runs `flatpak-builder --install-deps-from=flathub` on the manifest, with no step of
its own before that. Submit the repo with branch `main` and manifest path
`packaging/flatpak/com.recomplauncher.RecompLauncher.yml` (Forge only looks for a manifest at the
top of the repo by itself, so type the path). It watches the branch, and each new commit goes back
to its review before the store gets it.

## Flathub

Lint before submitting: `flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest com.recomplauncher.RecompLauncher.yml`
and `... appstream com.recomplauncher.RecompLauncher.metainfo.xml`.

## In the sandbox

- Updates come through Flatpak (from Flathub, once it's published there): the launcher's own
  updater is off (`flatpak::sandboxed()`).
- Many games ship as AppImages, and there's no FUSE in the sandbox to mount one. That needs
  nothing of its own here: on every Linux build the launcher unpacks AppImages with its own
  SquashFS and DwarFS readers (`appimage.rs`) and never runs one. A release's AppImage is unpacked at install
  and update, and one the player brings in is unpacked into their Recomp Library (`plain.rs`).
  The game starts from `AppRun` with `APPDIR` and `ARGV0` set. The cache folder earlier versions
  unpacked AppImages into (`~/.var/app/<id>/cache/appimage-run`) is removed once, at start.
  What this means for recomp developers is in [docs/FLATPAK.md](../../docs/FLATPAK.md).
- A recomp that ships only a `.flatpak` file needs the PC's own flatpak, which the sandbox may not
  reach (Flathub flags `--talk-name=org.freedesktop.Flatpak`, so the manifest leaves it out). The
  launcher says so and shows the command that turns it on for the player:
  `flatpak override --user --talk-name=org.freedesktop.Flatpak com.recomplauncher.RecompLauncher`.
- Games install to `~/Games/Recomp Library` by default, or to another drive (`/run/media`, `/media`,
  `/mnt`): the manifest grants those. Saves and settings live under
  `~/.var/app/com.recomplauncher.RecompLauncher/`.
- Every file or folder pick opens the system's picker (the portal), in TV mode too: the
  launcher's own browser sees only the granted folders. A pick elsewhere comes back as a
  `/run/user/…/doc/…` path, fine for ROMs. An install folder there is slower, so an info box
  suggests ~/Games or another drive.
- Emulator auto-detect is off: the sandbox can't read the emulators' settings, so players add
  their ROM folders by hand. First-time setup offers "Use Games/ROMs": `~/Games/ROMs`, made when
  picked, read directly with no picker.

- Settings → Start with your PC asks the Background portal (`autostart.rs`), which needs no
  permission in the manifest. The portal writes `~/.config/autostart/com.recomplauncher.RecompLauncher.desktop`
  itself (the desktop may ask the player first; Plasma doesn't) with `flatpak run ... --background`,
  and Plasma's Autostart page lists it, with a plain icon because the portal's file names none.
  The sandbox can't read that file, so the launcher keeps the player's choice in its settings.
- Steam and desktop shortcuts start `flatpak run com.recomplauncher.RecompLauncher`. The sandbox
  can't see Steam's process, so Steam counts as open while its command pipe has a reader
  (`~/.steam/steam.pipe`, or Flathub Steam's under `~/.var/app/com.valvesoftware.Steam`).

## Not done yet

- The Flathub submission itself (a PR to flathub/flathub). Its copy of the manifest swaps the
  `type: dir` source for `type: git` with a published release's `tag` and `commit`, and the
  metainfo needs that release in `<releases>`.
