# plugins/

RecompLauncher's own plugins, one folder each (`plugins/<id>/`, named for the id in its
`plugin.json`). They aren't part of the launcher's build. recomplauncher.com reads this folder on
main and builds a zip of a plugin when its `version` goes up. Changing a plugin's files without
raising its version builds nothing. Ruben signs each zip and the plugin list with RecompStore
Signer, and Settings > Plugins > Get Plugins installs from that signed list. A change here reaches
players only once it's merged, built and signed.

How to write a plugin: [the plugin guide](../docs/PLUGINS.md). How the site builds, signs and lists
them: `docs/backend/58-launcher-plugins.md` in the site's repository.

The tests in `src-tauri/src/plugins.rs` check that every plugin here passes the launcher's own
check, sits in a folder named for its id, and has the files it names.

## default.json

A list of plugin ids that every launcher installs and turns on once, the first time a signed list
marks them. The player can turn one off or remove it for good: a later list never adds it back or
turns it on again. A launcher skips one, and offers it later, when the plugin isn't made for its
system, every version is pulled, or it needs a newer launcher.

It's only for RecompLauncher's own plugins. It's an empty list (`[]`) on purpose, until one of
ours needs to be there for everyone (an emulator plugin, for example). Don't fill it, and don't
delete it. Change it only with the maintainers' OK, in a reviewed pull request.

## pulled.json

Versions taken back, with the reason players see:

```json
{"example-plugin": {"1.2.0": "It deleted saves on Linux. 1.2.1 fixes it."}}
```

The list then points at the newest version that isn't pulled. A launcher that has a pulled version
turns it off once and shows the reason. The player can still turn it on again. With every version
pulled, the plugin stays in the list with no download. Taking a plugin's folder out instead drops
it from the list without telling anyone, so pull it when players should know. There's no
`pulled.json` until something is pulled.
