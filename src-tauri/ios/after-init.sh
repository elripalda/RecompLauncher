#!/usr/bin/env bash
# Run right after `npx tauri ios init`, by every workflow that builds the iPhone app. The Xcode
# project (src-tauri/gen/apple) is made new each run and isn't kept in the repo, and
# `tauri ios init` fills it with a white launch screen, Tauri's own icon and Tauri's own start. This
# puts the launcher's in their place.
set -euo pipefail
cd "$(dirname "$0")/../.."

apple=src-tauri/gen/apple
icons="$apple/Assets.xcassets/AppIcon.appiconset"
test -d "$icons" || { echo "No Xcode project yet: run 'npx tauri ios init' first." >&2; exit 1; }

# The launch screen: the launcher's boot colour with its mark in the middle. The mark is a picture
# in the app's own set, where the app finds it too (FramePlugin.swift cover).
cp src-tauri/ios/LaunchScreen.storyboard "$apple/LaunchScreen.storyboard"
rm -rf "$apple/Assets.xcassets/LaunchMark.imageset"
cp -R src-tauri/ios/LaunchMark.imageset "$apple/Assets.xcassets/LaunchMark.imageset"

# The app's start: a game the player pressed Play on, or the launcher (games/main.mm).
start=$(find "$apple/Sources" -name main.mm)
test "$(echo "$start" | wc -l | tr -d ' ')" = 1 && test -f "$start" || { echo "Not one main.mm in the Xcode project: $start" >&2; exit 1; }
grep -q 'ffi::start_app' "$start" || { echo "Tauri's main.mm starts the app another way now: games/main.mm has to follow." >&2; exit 1; }
cp src-tauri/ios/games/main.mm "$start"

# The icon, from the same picture as every other system's (src-tauri/icons/icon.svg). iOS cuts the
# corners itself and takes no see-through pixels, so its icon is the dark tile right to the edges:
# the picture without its rounding, over the tile's own colour.
work=$(mktemp -d)
sed 's/ rx="[0-9.]*"//' src-tauri/icons/icon.svg > "$work/icon.svg"
npx tauri icon "$work/icon.svg" --output "$work/out" --ios-color '#050608'
# The files are named as the project's icon set lists them (Contents.json), so they replace
# Tauri's one for one. Fewer than the set holds means the names no longer match.
made=$(find "$work/out/ios" -name 'AppIcon-*.png' | wc -l | tr -d ' ')
want=$(find "$icons" -name 'AppIcon-*.png' | wc -l | tr -d ' ')
test "$made" -ge "$want" || { echo "tauri icon made $made iPhone icons, the project has $want." >&2; exit 1; }
cp "$work"/out/ios/AppIcon-*.png "$icons/"
rm -rf "$work"
