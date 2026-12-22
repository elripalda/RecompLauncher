#!/usr/bin/env bash
# Builds the test launcher and the test games for the simulator:
#   build.sh <Frameworks folder from src-tauri/ios/games/build.sh> <new folder for the results>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
games="$here/../../src-tauri/ios/games"
parts="$1"
mkdir "$2" || { echo "The results go into a folder that isn't there yet." >&2; exit 1; }
out="$(cd "$2" && pwd)"
sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
cc=(xcrun clang -target arm64-apple-ios16.4-simulator -isysroot "$sdk" -fobjc-arc -fmodules -fcxx-modules -O1 -Wno-deprecated-declarations -Wno-objc-method-access)

plist() { # file, id, program, name, more keys, least iOS, kind
  cat > "$1" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$2</string>
<key>CFBundleExecutable</key><string>$3</string>
<key>CFBundleName</key><string>$4</string>
<key>CFBundleDisplayName</key><string>$4</string>
<key>CFBundlePackageType</key><string>${7:-APPL}</string>
<key>CFBundleVersion</key><string>1.2.3</string>
<key>CFBundleShortVersionString</key><string>1.2.3</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>MinimumOSVersion</key><string>${6:-16.4}</string>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>UILaunchScreen</key><dict/>
<key>DTPlatformName</key><string>iphonesimulator</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>
${5:-}
</dict></plist>
P
}

host="$out/Host.app"
mkdir "$host"
"${cc[@]}" -c "$here/host.m" -o "$out/host.o"
xcrun clang++ -target arm64-apple-ios16.4-simulator -isysroot "$sdk" -std=c++17 -I "$here/stub" -c "$games/main.mm" -o "$out/main.o"
"${cc[@]}" "$out/main.o" "$out/host.o" -lc++ -framework UIKit -o "$host/Host"
plist "$host/Info.plist" com.recomplauncher.test Host Host '<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>test</string><key>CFBundleURLSchemes</key><array><string>recomplauncher</string></array></dict></array><key>NSPhotoLibraryAddUsageDescription</key><string>For the screenshots you take while you play.</string><key>UIFileSharingEnabled</key><true/><key>LSSupportsOpeningDocumentsInPlace</key><true/>'
bash "$games/embed.sh" "$parts" "$host"

part="$out/Part.framework"
mkdir "$part"
"${cc[@]}" -dynamiclib -install_name @rpath/Part.framework/Part "$here/part.m" -framework Foundation -o "$part/Part"
plist "$part/Info.plist" test.part Part Part '' 16.4 FMWK
codesign --force --sign - "$part"

guest() { # name, 1 for a scene's window, title, more keys, least iOS, "without" for a game whose library is missing
  local app="$out/$1/Payload/$1.app"
  mkdir -p "$app/Frameworks" "$app/PlugIns/widget.appex" "$app/_CodeSignature"
  "${cc[@]}" "-DSCENE=$2" "$here/guest.m" "$part/Part" -Wl,-rpath,@executable_path/Frameworks -o "$app/$1"
  # iOS 27 stops an app that was made with its tools and has no scenes. The older games are the ones
  # made before that, so that's what they say they are.
  if [ "$2" = 0 ]; then
    xcrun vtool -set-build-version iossim 16.4 18.0 -replace -output "$app/$1" "$app/$1"
    codesign --force --sign - "$app/$1"
  fi
  test "${6:-}" = without || cp -R "$part" "$app/Frameworks/"
  plist "$app/Info.plist" "test.$1" "$1" "$3" "${4:-}" "${5:-16.4}"
  printf 'words of %s' "$1" > "$app/words.txt"
}
scenes='<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict><key>UISceneConfigurationName</key><string>Default</string><key>UISceneDelegateClassName</key><string>Guest</string></dict></array></dict></dict>'
guest older 0 'An Older Game'
guest newer 1 'A Newer Game' "$scenes"
guest turned 0 'A Landscape Game' '<key>TestTurned</key><true/>'
guest broken 0 'A Broken Game' '' 16.4 without
guest future 1 'A Game For A Later iOS' "$scenes" 99.0
find "$out" -maxdepth 4 | head -60
