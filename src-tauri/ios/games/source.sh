#!/usr/bin/env bash
# Makes the source the games part is built from: LiveContainer at a fixed commit, without its own
# screens, with our changes (lc.patch) and our files (overlay) in it.
#   source.sh <new folder>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
to="${1:?a new folder for the source}"
. "$here/version.sh"

get() { # repo, commit, folder
  test ! -e "$3/.git" || { echo "$3 already holds a source: give a new folder" >&2; exit 1; }
  mkdir -p "$3"
  git -C "$3" init -q
  git -C "$3" remote add origin "$1"
  for try in 1 2 3 4; do
    git -C "$3" fetch -q --depth 1 origin "$2" && break
    test "$try" -lt 4 || { echo "Couldn't get $1 at $2" >&2; exit 1; }
    sleep $((try * 5))
  done
  git -C "$3" -c advice.detachedHead=false checkout -q FETCH_HEAD
  test "$(git -C "$3" rev-parse HEAD)" = "$2"
}
get "$LC_REPO" "$LC_COMMIT" "$to"
get "$LITEHOOK_REPO" "$LITEHOOK_COMMIT" "$to/litehook"

# LiveContainer's screens, its several-games-at-once mode, its shortcuts and its icon and archive
# readers: the launcher has its own of each, or doesn't use them.
ui="$to/LiveContainerSwiftUI"
rm -rf "$ui/App" "$ui/Views" "$ui/MultitaskSupport" "$ui/ViewApp.intentdefinition"
rm -f "$ui"/Models/*.swift "$ui"/Utilities/*.swift
find "$ui" \( -name 'unarchive.*' -o -name archive.h -o -name archive_entry.h -o -name IconServices.m -o -name OfflineClassicModeProbe.m \) -delete

git -C "$to" apply --whitespace=nowarn "$here/lc.patch"
cp -R "$here/overlay/." "$to/"
mkdir -p "$to/LiveContainer.xcodeproj/xcshareddata/xcschemes"
cp "$here/RecompGames.xcscheme" "$to/LiveContainer.xcodeproj/xcshareddata/xcschemes/"
