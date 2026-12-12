# Releasing RecompLauncher

1. **Bump the version.** Change it in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` (and `Cargo.lock`) and `package.json`, add the patch notes as `patch-notes/<version>.md` (for example `patch-notes/0.95-beta-1.md`), and push to `main`.
2. **Wait for the run.** The version bump starts **Release builds** on its own: it makes the tag (`v<version>`), builds Windows, Linux, Mac and Android, checks that every file is this version, and puts them in a draft release. (You can also start it from the Actions page with a tag.)
3. **Sign the Windows installer.** Download `RecompLauncher_<version>_x64-setup.exe` from the draft and sign it with the Certum certificate.
4. **Upload it under the same name.** In the draft, delete the unsigned installer and upload the signed one. The file name has to stay exactly the same.
5. **Run Release check.** From the Actions page, run **Release check** with the tag. It has to be green: every file is this version, the installer is this version inside, it's signed, and it isn't another release's file.
6. **Publish.** The draft already has the patch notes from `patch-notes/`. Check them and publish. Release check runs again by itself when the release is published or edited.
7. **Remove the notes file.** Once the release is out, delete its file from `patch-notes/`. The notes live on the [Releases](https://github.com/elripalda/RecompLauncher/releases) page from then on, so the folder only ever holds the next release's draft.

The Mac app is signed with the Developer ID certificate and notarized by Apple in the run (the `APPLE_*` secrets, see [docs/BUILDING.md](docs/BUILDING.md#signing-mac-releases)), so it needs nothing by hand either. Without those secrets the run fails: a Mac release that macOS blocks on first open would be a step back from the ones before it.

The Android app is signed in the run with RecompLauncher's own key (the `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD` secrets), so it needs nothing by hand. Without those secrets the run fails: a release is never signed with another key, because phones would refuse it as an update.

Never publish a release whose files carry another version. Launchers would update to the same version again and again.
