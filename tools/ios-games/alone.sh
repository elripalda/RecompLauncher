#!/usr/bin/env bash
# Makes a game for the iPhone open on a simulator as an app of its own, the way test.cjs does it for
# the launcher's games: every program in it says it's for a simulator.
#   alone.sh <the .app> <its new id>
set -euo pipefail
app="$1"
plutil -replace CFBundleIdentifier -string "$2" "$app/Info.plist"
rm -rf "$app/PlugIns" "$app/Watch" "$app/_CodeSignature"
find "$app" -type f | while read -r file; do
  build="$(vtool -show-build "$file" 2> /dev/null || true)"
  case "$build" in *"platform IOS"*) ;; *) continue ;; esac
  least="$(awk '/minos/ {print $2; exit}' <<< "$build")"
  sdk="$(awk '/ sdk/ {print $2; exit}' <<< "$build")"
  vtool -set-build-version iossim "$least" "$sdk" -replace -output "$file" "$file" 2> /dev/null
  codesign --force --sign - "$file"
done
find "$app" -name '*.framework' -maxdepth 2 -exec codesign --force --sign - {} \;
codesign --force --sign - "$app"
