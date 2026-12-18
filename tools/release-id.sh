#!/usr/bin/env bash
# Prints the id of the release for a tag, draft or published. A published release is found by its
# tag. A draft is only in GitHub's list of releases, and that list can lag right after the draft is
# made or gets files (the 0.95 Beta 1 build was refused because the list showed its draft with no
# files). So the list is asked again for a while when the draft isn't in it, and the release's own
# files are then read by this id (repos/<repo>/releases/<id>), which is always up to date.
# With several drafts for one tag the newest is used.
# Usage: tools/release-id.sh <tag> [tries]   (default 12 tries, 10 seconds apart; needs GH_TOKEN
# and GITHUB_REPOSITORY). Prints nothing and exits 1 when there's no release for the tag.
set -u
tag="${1:?usage: release-id.sh <tag> [tries]}"
tries="${2:-12}"
# Only a number is an id: on a miss gh prints GitHub's error message instead.
number() { [[ "$1" =~ ^[0-9]+$ ]] && echo "$1"; }
id=$(number "$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/$tag" --jq .id 2>/dev/null)")
n=0
while [ -z "$id" ] && [ "$n" -lt "$tries" ]; do
  [ "$n" -gt 0 ] && sleep "${RELEASE_ID_WAIT:-10}"
  id=$(number "$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
    --jq "[.[] | select(.tag_name == \"$tag\")] | sort_by(.created_at) | last | .id // empty" 2>/dev/null)")
  n=$((n + 1))
done
[ -n "$id" ] || exit 1
echo "$id"
