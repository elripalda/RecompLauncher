#!/usr/bin/env bash
# Build the current checkout, including local edits, without copying build caches into the sources.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
out="$root/dist/arch"
mkdir -p "$out"
cd "$root"
version=$(sed -n 's/^  "version": "\([^"]*\)",$/\1/p' src-tauri/tauri.conf.json)
pkgver=$(bash tools/release-version.sh arch "$version")
# .cargo has the build settings every build needs (aws-lc starting on first use, #1055).
git ls-files -z --cached --others --exclude-standard -- .cargo src-tauri ui plugins docs LICENSE package.json \
  | tar --null --verbatim-files-from --files-from=- --transform='s,^,recomplauncher/,' -czf "$out/recomplauncher-source.tar.gz"
digest=$(sha256sum "$out/recomplauncher-source.tar.gz")
sed -e "s/@PKGVER@/$pkgver/" -e "s/@SHA256@/${digest%% *}/" packaging/arch/PKGBUILD.in > "$out/PKGBUILD"
cd "$out"
exec makepkg "$@"
