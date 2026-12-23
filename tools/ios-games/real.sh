#!/usr/bin/env bash
# Gets a few games of the Catalog's from their own releases, for test.cjs to play:
#   real.sh <new folder>
# One of each kind of game there is: different engines, sizes, and ways to draw. A release that's
# gone or renamed is said and left out: the test is about the launcher, not about them. SpeedBreaker isn't
# one of them: it hangs a Mac's whole simulator, on its own too, and nothing after it could be tested.
set -euo pipefail
mkdir "$1" || { echo "The games go into a folder that isn't there yet." >&2; exit 1; }
out="$(cd "$1" && pwd)"

games='
dusklight TwilitRealm/dusklight v2.0.4 Dusklight-*-ios-arm64.ipa
gen1recomp bryanthaboi/gen1recomp v0.4.18 gen1recomp++-*-ios.ipa
gen2recomped UNDERdecoded/Gen2Recomped v0.8.75 Gen2Recomped-*-ios.ipa
devilutionx diasurgical/DevilutionX 1.5.5 devilutionx-iOS.ipa
techmino 26F-Studio/Techmino v0.17.14 Techmino_iOS.ipa
opentyrian wlfn1116/OpenTyrian2000-Engaged 1.5.3 OpenTyrian2000-Engaged-iOS.ipa
downhill skuza-oss/downhill-revived v0.8.13 DownhillRevived-*-ios-experimental.ipa
dkr ThatGuyMcd/DKR-R Version1.0.8 DKR-R-1.0.8-iOS-arm64.ipa
melee 999sian/melee-pc v0.4.2 Melee-iOS-arm64.ipa
'

get() { # id, repository, release, file
  if ! gh release download "$3" -R "$2" -p "$4" -O "$out/$1.ipa" 2> "$out/$1.txt"; then
    echo "$1: not there ($(tail -1 "$out/$1.txt"))"
    return 0
  fi
  mkdir "$out/$1"
  unzip -q "$out/$1.ipa" -d "$out/$1" || echo "$1: its file doesn't open"
  app="$(find "$out/$1/Payload" -maxdepth 1 -name '*.app' -print -quit)"
  exe="$(plutil -extract CFBundleExecutable raw -o - "$app/Info.plist")"
  echo "$1: $(du -h "$out/$1.ipa" | cut -f1), for iOS $(plutil -extract MinimumOSVersion raw -o - "$app/Info.plist"), $(lipo -archs "$app/$exe"), $(vtool -show-build "$app/$exe" | awk '/platform/ {print $2; exit}')"
}

while read -r id repo tag file; do
  test -z "$id" || get "$id" "$repo" "$tag" "$file" &
done <<< "$games"
wait
