# Games inside the launcher on Android: the try-out

Test build only, not part of any release. A small app with just the part that runs a game inside the
launcher (`src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/inside`), so it can be tried
with a real game on an emulator in minutes. `run.sh` installs a game's normal APK in it, opens it,
closes it, opens it again and says what happened. The workflow is `.github/workflows/android-inside.yml`.
