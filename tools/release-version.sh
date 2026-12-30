#!/usr/bin/env bash
# What a RecompLauncher version looks like, and how each place writes it. The release, the Arch
# package and the release check all ask this, so a version one of them takes, all of them take:
#   0.95.0, 0.95.1, 0.95.0-beta.3, 0.95.0-beta.3.1 (a fix for Beta 3), 0.95.0-rc.1
# Usage: tools/release-version.sh <arch|android|title|notes> <version or tag>
#        tools/release-version.sh find <text>   (the versions in it, one per line)
set -euo pipefail
what="${1:?usage: release-version.sh <arch|android|title|notes|find> <version>}"
# Every number that follows, also one too many: 0.95.0-beta.3.1.1 isn't a file of 0.95.0-beta.3.1.
number='[0-9]+(\.[0-9]+){2,}'
label='-[A-Za-z]+(\.[0-9]+)+'
if [ "$what" = find ]; then
  grep -oE "$number($label)?" <<< "$2" || true
  exit 0
fi

ver="${2#v}"
refuse() {
  echo "Not a RecompLauncher version: $ver (0.95.0, 0.95.0-beta.3, 0.95.0-beta.3.1 or 0.95.0-rc.1)." >&2
  echo "A beta goes up to 89, an rc up to 8, a fix from 1 to 9, and no number starts with a 0." >&2
  exit 1
}
# The highest numbers are what fits in Android's code (android_code). They're checked for every use,
# so a version Android can't have is refused before its tag is made.
[[ "$ver" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)(-(beta|rc)\.([1-8]?[0-9])(\.([1-9]))?)?$ ]] || refuse
major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]} patch=${BASH_REMATCH[3]}
stage=${BASH_REMATCH[5]} pre=${BASH_REMATCH[6]} fix=${BASH_REMATCH[8]:-0}
[ "$stage" != rc ] || [ "$pre" -le 8 ] || refuse
short="$major.$minor"
[ "$patch" = 0 ] || short="$major.$minor.$patch"

# Android goes by one number that has to go up with every release: ten for each beta (so a fix for
# it fits in between), then the release candidates, then the release itself.
android_code() {
  local step=999
  [ "$stage" != beta ] || step=$((pre * 10 + fix))
  [ "$stage" != rc ] || step=$((900 + pre * 10 + fix))
  echo $((major * 10000000 + minor * 100000 + patch * 1000 + step))
}

pre_name="$pre${BASH_REMATCH[7]}"
case "$what" in
  # makepkg forbids hyphens in pkgver, and a separator before "beta" would sort after the release.
  arch) echo "${ver/-/}" ;;
  android) android_code ;;
  title)
    case "$stage" in
      beta) echo "RecompLauncher $short Beta $pre_name" ;;
      rc) echo "RecompLauncher $short RC $pre_name" ;;
      *) echo "RecompLauncher $short" ;;
    esac ;;
  notes) echo "patch-notes/$short${stage:+-$stage-$pre_name}.md" ;;
  *) echo "Unknown: $what" >&2; exit 1 ;;
esac
