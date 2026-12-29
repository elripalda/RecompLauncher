#!/usr/bin/env bash
# The version is written in three files, and each is used: tauri.conf.json names the installers,
# Cargo.toml is what the launcher calls itself by, package.json is npm's. Exits 1 when one isn't
# the tag's: a launcher that calls itself by an older version would offer its own update forever.
# Usage: tools/check-source-versions.sh v0.95.0-beta.3   (in the folder with the sources)
set -euo pipefail
ver="${1:?usage: check-source-versions.sh <tag>}"
ver="${ver#v}"
fail=0
check() {
  [ "$2" = "$ver" ] && return
  echo "::error::$1 says $2, but this release is $ver."
  fail=1
}
json_version() { sed -n 's/^  "version": "\([^"]*\)",\{0,1\}\r\{0,1\}$/\1/p' "$1" | head -n1; }
check package.json "$(json_version package.json)"
check src-tauri/tauri.conf.json "$(json_version src-tauri/tauri.conf.json)"
check src-tauri/Cargo.toml "$(sed -n 's/^version = "\([^"]*\)".*/\1/p' src-tauri/Cargo.toml | head -n1)"
exit "$fail"
