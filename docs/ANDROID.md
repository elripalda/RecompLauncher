# Android builds

RecompLauncher runs on Android phones, tablets and Android TV boxes (Android 8.0 or newer). Each
game there is an app of its own: the launcher downloads your APK from your GitHub release, Android
installs it, and Play opens it. There's no special SDK and no store account. If your recomp
already builds an APK, you're most of the way there.

This page covers what your APK needs, how to put it in a release, and how to test it. The rest of
the developer guide is in [DEVELOPERS.md](DEVELOPERS.md).

## The short version

1. Build a release APK, **signed with your own key** (the same key for every release).
2. Raise `versionCode` in every release.
3. Upload the `.apk` to your GitHub release, next to your Windows and Linux files, with `android`
   and the processor in its name: `MyRecomp-v1.2.0-android-arm64.apk`.
4. That's it. recomplauncher.com finds the APK in your release within about half an hour, checks
   it, and Android players see your game. Already listed? Nothing to send. New? [Submit it](https://recomplauncher.com/submit?platform=pc)
   and switch on Android in the Builds step.

## What your APK needs

- **Signed, with one key, forever.** Android only installs an update over your game when it's
  signed with the same key as the copy the player has. An unsigned APK isn't taken. A new key
  shows on our side as "needs a look" (it can mean the file isn't yours), and players would have
  to uninstall to get it, losing whatever your game kept inside the app. Make a release keystore
  once, back it up, and sign every release with it.
- **Not signed with a debug key.** Android Studio's debug key is different on every machine and
  every CI runner, so each build would look like a new app. APKs with `debug` in the name are
  only picked when there's nothing else.
- **A `versionCode` that goes up every release.** Android won't put an older or equal
  `versionCode` over a newer one. The launcher shows your `versionName` to players.
- **The same package name (`applicationId`) every release.** It's how the launcher knows the app
  on the phone is your game.
- **64-bit ARM code (`arm64-v8a`).** That's almost every phone and TV box players use. A universal
  APK (several ABIs in one) is fine too. When a release has several APKs, the arm64 or universal
  one is picked over 32-bit, x86 and debug ones.
- **Not a headset build.** APKs for Quest or Pico are never picked.
- **A normal launcher activity** (`MAIN` + `LAUNCHER` in your manifest), which is what Play opens.
  For Android TV boxes like the NVIDIA Shield, also add `LEANBACK_LAUNCHER` and a banner, and mark
  the touchscreen as not required, so your game shows on the TV's home screen too:

```xml
<uses-feature android:name="android.hardware.touchscreen" android:required="false" />
<uses-feature android:name="android.software.leanback" android:required="false" />
<application android:banner="@drawable/banner" ...>
    <activity ...>
        <intent-filter>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.LAUNCHER" />
            <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
        </intent-filter>
    </activity>
</application>
```

## Releases

- **Same release or its own, either works.** Put the APK in the same release as your PC builds,
  or in a release of its own (`v1.2.0-android`) when it's ready at a different time. Your PC
  version isn't held back by it either way: the store takes the newest release with an APK for
  Android, and the newest with a PC build for PC.
- **Pre-releases count** when you have no full release with an APK yet.
- **One APK per release is easiest.** If you ship several (one per ABI), keep `arm64` or
  `universal` in the name of the one phones should get.
- **Not a zip.** Upload the `.apk` itself. A zip with an APK inside isn't read.

## Building on Linux

You don't need Windows or Android Studio's window. Gradle builds the APK from the command line on
Linux, so it fits the same CI that builds your Linux release. The usual setup:

1. Java 17 and the Android SDK (`cmdline-tools`, then `sdkmanager "platforms;android-35"
   "build-tools;35.0.0" "ndk;<version>"`). GitHub's `ubuntu-latest` runners already have the SDK;
   add `actions/setup-java` for Java 17.
2. Keep your keystore as a CI secret (base64), write it to a file in the job, and pass its path and
   passwords to your `signingConfigs` in `build.gradle(.kts)` from environment variables. Never
   commit the keystore or its passwords.
3. `./gradlew assembleRelease`, then rename the APK from `app/build/outputs/apk/release/` to
   `MyRecomp-<version>-android-arm64.apk` and upload it with the rest of the release.

On SDL, the Android project that comes with SDL is the usual starting point: your native code
builds with the NDK's CMake, much like your Linux build.

## Testing

- **Without the launcher:** `adb install -r MyRecomp-android-arm64.apk`, or copy the APK to the
  phone and open it. This checks your game itself.
- **With the launcher:** install RecompLauncher on the device from
  [recomplauncher.com/get](https://recomplauncher.com/get). Once your release is up, find your game
  in the Catalog and press Install: that's the exact path players take, update checks included.
  Install a release signed with the same key first if you've been testing debug builds, or Android
  will refuse the update.
- **Opened from the launcher:** Play starts your app with an extra `RECOMPLAUNCHER` set to `"1"`,
  like the environment variable on PC. `RL_SESSION` is added when the game has Recomp Achievements.
- Problems in the launcher on a device? Settings > Report a Problem sends us the launcher's log.

## Saves, Easy Setup and settings

An APK has no `recomplauncher.json`. What the launcher knows about your Android build comes from
the file in your **PC release**, or from the store's listing when you only ship Android.

- **Cloud saves:** keep saves in shared storage and add `android_saves`, or add the save door, one
  Java file, to keep them private. Both are in DEVELOPERS.md:
  [cloud saves on Android](DEVELOPERS.md#android_saves-and-android_saves_shared-cloud-saves-on-android)
  and [Save door](DEVELOPERS.md#save-door-cloud-saves-for-android-builds-that-keep-saves-private).
  With `android_saves_shared`, players carry one save between phone and PC.
- **The player's copy (Easy Setup):** the launcher finds the player's game files on the phone and
  offers them in Android's file picker, under RecompLauncher. So ask for the file with Android's
  picker (`ACTION_OPEN_DOCUMENT` or `ACTION_GET_CONTENT`) and the player's copy is a tap away. The
  match uses the `inputs` in your PC release's `recomplauncher.json` (file types and checks), so
  keep them accurate.
  With `dumps` or `check.ids` in there, players also get Check My Copy on the game's page, before
  they open the game. `dumps` tell them whether their file is a version you list. `check.ids` only
  tell them it's the right game. Both come from your PC release, so if the Android build takes other
  versions, players are told about the PC ones.
- **Controllers:** Android players often use a controller, and TV boxes always do. Make menus,
  settings and quitting work on a controller (see
  [Controllers and Big Picture mode](DEVELOPERS.md#controllers-and-big-picture-mode)).

## Virus checks

Every new APK is checked with VirusTotal, like Windows and Linux builds. If several engines flag
it, the release waits and we get in touch before players get it. Nothing for you to do otherwise.

## Adding Android to a game that's already listed

Publish a release with the APK and it's picked up on its own. You can also add it from your
[developer hub](https://recomplauncher.com/developers): the Systems card on your listing lets you
name the Android file, and the team approves it.
