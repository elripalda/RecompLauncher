#!/usr/bin/env bash
# Puts the games part (build.sh) into a finished iPhone app and seals it again.
#   embed.sh <Frameworks folder from build.sh> <RecompLauncher.app>
#   embed.sh <Frameworks folder from build.sh> <RecompLauncher.ipa> <the .ipa to make>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
from="${1:?the Frameworks folder}"
app="${2:?the app}"
if [ -f "$app" ]; then
  made="${3:?the .ipa to make}"
  case "$made" in /*) ;; *) made="$PWD/$made" ;; esac
  test ! -e "$made" || { echo "$made is there already." >&2; exit 1; }
  open="$(mktemp -d)"
  unzip -q "$app" -d "$open"
  bash "$0" "$from" "$(find "$open/Payload" -maxdepth 1 -name '*.app')"
  (cd "$open" && zip -qry "$made" Payload)
  ls -l "$app" "$made"
  exit 0
fi
exe="$app/$(plutil -extract CFBundleExecutable raw -o - "$app/Info.plist")"
mkdir -p "$app/Frameworks"
for part in "$from"/*; do
  test ! -e "$app/Frameworks/$(basename "$part")" || { echo "$app already has the games part." >&2; exit 1; }
  cp -R "$part" "$app/Frameworks/"
done
# "-": a seal with no one's name on it. AltStore and SideStore read what the app asks for from it
# (more memory for a game) and sign everything again with the player's own certificate.
for part in "$app"/Frameworks/*; do codesign --force --sign - --timestamp=none "$part"; done
if [ "$(plutil -extract DTPlatformName raw -o - "$app/Info.plist")" = iphonesimulator ]; then
  # A Mac stops an app that asks for more without an Apple ID behind it.
  codesign --force --sign - --timestamp=none "$app"
else
  codesign --force --sign - --timestamp=none --entitlements "$here/entitlements.plist" "$app"
fi
codesign --verify --deep "$app"
codesign -d --entitlements - "$app" 2>/dev/null | head -20
file "$exe"
