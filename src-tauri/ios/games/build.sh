#!/usr/bin/env bash
# Builds the part of the iPhone app that runs games inside it, on a Mac with Xcode:
#   build.sh iphoneos|iphonesimulator <new folder for the results>
# The results go into a finished app with embed.sh.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
sdk="$1"
mkdir "$2" || { echo "The results go into a folder that isn't there yet." >&2; exit 1; }
out="$(cd "$2" && pwd)"
work="$out/work"
bash "$here/source.sh" "$work/src"

# Unsigned: whoever installs the app signs all of it (AltStore, SideStore, or ios.yml's last step).
xcodebuild build \
  -project "$work/src/LiveContainer.xcodeproj" -scheme RecompGames -configuration Release \
  -sdk "$sdk" -destination "generic/platform=$([ "$sdk" = iphoneos ] && echo 'iOS' || echo 'iOS Simulator')" \
  -derivedDataPath "$work/dd" -clonedSourcePackagesDirPath "$work/packages" \
  -IDEBuildingContinueBuildingAfterErrors=YES \
  ARCHS=arm64 ONLY_ACTIVE_ARCH=NO IPHONEOS_DEPLOYMENT_TARGET=16.4 \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
  DEBUG_INFORMATION_FORMAT=dwarf GCC_WARN_INHIBIT_ALL_WARNINGS=YES SWIFT_SUPPRESS_WARNINGS=YES \
  > "$out/build.log" 2>&1 || { grep -nE 'error:|fatal|FAILED|Undefined|ld: ' "$out/build.log" | head -80; tail -40 "$out/build.log"; exit 1; }

products="$work/dd/Build/Products/Release-$sdk"
mkdir "$out/Frameworks"
for part in LiveContainerShared.framework LiveContainerSwiftUI.framework TweakLoader.dylib TestJITLess.dylib; do
  test -e "$products/$part" || { echo "Not built: $part" >&2; ls -R "$products" | head -60; exit 1; }
  cp -R "$products/$part" "$out/Frameworks/"
done
# Nothing on the phone reads these.
find "$out/Frameworks" \( -name Headers -o -name PrivateHeaders -o -name Modules \) -prune -exec rm -rf {} +
cp "$work/src/LICENSE" "$out/Frameworks/LiveContainerShared.framework/LICENSE.txt"
du -sh "$out/Frameworks"/*
