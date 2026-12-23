#!/usr/bin/env bash
# Install a verified locked Preview into a new isolated directory only.
set -Eeuo pipefail
test "$#" = 3 || { echo "Usage: $0 ARTIFACT_DIR FULL_COMMIT NEW_OUTPUT_DIR" >&2; exit 2; }
root=$(git rev-parse --show-toplevel)
source=$2
[[ "$source" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid source SHA" >&2; exit 2; }
test "$(git -C "$root" rev-parse "$source^{commit}")" = "$source"
tree=$(git -C "$root" rev-parse "$source^{tree}")
out=$(realpath -m "$3")
case "$out/" in "$root/"*) echo "Output must be outside checkout" >&2; exit 1;; esac
test ! -e "$out" || { echo "Output already exists" >&2; exit 1; }
artifact=$(realpath "$1")
parent=$(dirname "$out")
mkdir -p "$parent"
tmp=$(mktemp -d "$parent/.preview-stage.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
git -C "$root" show "$source:release/preview-version" > "$tmp/version"
git -C "$root" show "$source:package-lock.json" > "$tmp/package-lock.json"
version=$(cat "$tmp/version")
lock=$(sha256sum "$tmp/package-lock.json" | cut -d' ' -f1)
python3 "$root/scripts/preview-provenance.py" verify "$artifact" "$version" "$source" "$tree" "$lock" --lock-file "$tmp/package-lock.json"
mkdir -p "$tmp/output/artifact"
for name in "terminal-toolkit-$version-linux-locked.tar.gz" preview-provenance.json SHA256SUMS; do
  cp -- "$artifact/$name" "$tmp/output/artifact/$name"
done
python3 "$root/scripts/preview-provenance.py" verify "$tmp/output/artifact" "$version" "$source" "$tree" "$lock" --lock-file "$tmp/package-lock.json"
tar -xzf "$tmp/output/artifact/terminal-toolkit-$version-linux-locked.tar.gz" -C "$tmp/output"
(
  cd "$tmp/output/package"
  npm ci --offline --omit=dev --no-audit --no-fund
  npm ls --omit=dev --all > /dev/null
  test "$(node bootstrap.cjs --version)" = "terminal-toolkit v$version"
)
mv -T --no-clobber "$tmp/output" "$out"
test ! -e "$tmp/output" || { echo "Output appeared during staging" >&2; exit 1; }
printf 'Staged %s at %s\n' "$version" "$out"
