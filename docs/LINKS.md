# recomplauncher:// links

RecompLauncher registers the `recomplauncher://` scheme, so a web page, a shortcut or a script can
point at a game. `<id>` is the game's catalog id (letters, numbers and dashes, up to 80). A game of a
recomp that carries several is `<recomp id>--<id>`.

| Link | What happens |
| --- | --- |
| `recomplauncher://game/<id>` | Opens the game's page. |
| `recomplauncher://launch/<id>` | Opens the page, then asks "Play <game>?" |
| `recomplauncher://install/<id>` | Opens the page, then asks "Install <game>?", or "Update <game>?" when an update is waiting. |
| `recomplauncher://uninstall/<id>` | Opens the page, then shows the usual Uninstall window. |

A link never changes anything by itself: Launch, Install and Uninstall each wait for the player to
say yes in the launcher. Launch says so when the game isn't installed, Install when it already is
(unless an update is waiting), and Uninstall when it isn't installed. A game that's busy is said
about instead of asked: Install while it downloads, Launch while it's running, Uninstall while it
runs, downloads or is already uninstalling. A game the catalog doesn't have opens Discover with a
note.

One question at a time: a link that comes while another link's question (or the Uninstall window it
opened) is up is left alone.

If the launcher is closed, the link starts it and the question comes up once the window is ready.
If it's open, the window comes to the front. The same link twice within three seconds counts once.

Try one from a terminal:

```
# Windows
start recomplauncher://launch/zelda64-recomp
# Linux
xdg-open recomplauncher://launch/zelda64-recomp
# macOS
open recomplauncher://launch/zelda64-recomp
```
