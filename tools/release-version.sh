#!/usr/bin/env bash
# What a RecompLauncher version looks like, and how each place writes it. The release, the Arch
# package and the release check all ask this, so a version one of them takes, all of them take:
#   0.95.0, 0.95.1, 0.95.0-beta.3, 0.95.0-beta.3.1 (a fix for Beta 3), 0.95.0-rc.1
# Usage: tools/release-version.sh <arch|android|title|notes> <version or tag>
#        tools/release-version.sh find <text>   (the versions in it, one per line)
set -euo pipefail
what="${1:?usage: release-version.sh <arch|android|title|notes|find> <version>}"
number='[0-9]+\.[0-9]+\.[0-9]+'
label='-[A-Za-z]+\.[0-9]+(\.[0-9]+)?'
if [ "$what" = find ]; then
  grep -oE "$number($label)?" <<< "$2" || true
  exit 0
fi

ver="${2#v}"
[[ "$ver" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)(-(beta|rc)\.([0-9]+)(\.([0-9]+))?)?$ ]] || {
  echo "Not a RecompLauncher version: $ver (0.95.0, 0.95.0-beta.3, 0.95.0-beta.3.1 or 0.95.0-rc.1)" >&2
  exit 1
}
major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]} patch=${BASH_REMATCH[3]}
stage=${BASH_REMATCH[5]} pre=${BASH_REMATCH[6]} fix=${BASH_REMATCH[8]:-0}
short="$major.$minor"
[ "$patch" = 0 ] || short="$major.$minor.$patch"

# Android goes by one number that has to go up with every release: ten for each beta (so a fix for
# it fits in between), then the release candidates, then the release itself.
android_code() {
  local step=999
  [ "$stage" != beta ] || step=$((pre * 10 + fix))
  [ "$stage" != rc ] || step=$((900 + pre * 10 + fix))
  local most=89
  [ "$stage" != rc ] || most=8
  if [ "$minor" -gt 99 ] || [ "$patch" -gt 99 ] || [ "${pre:-0}" -gt "$most" ] || [ "$fix" -gt 9 ]; then
    echo "Android has no version code for $ver: a beta goes up to 89, an rc up to 8, a fix up to 9." >&2
    exit 1
  fi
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
