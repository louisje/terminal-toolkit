#!/usr/bin/env bash
# Verify local Preview artifacts without installing or publishing them.
set -Eeuo pipefail
test "$#" = 2 || { echo "Usage: $0 ARTIFACT_DIR FULL_COMMIT" >&2; exit 2; }
root=$(git rev-parse --show-toplevel)
source=$2
[[ "$source" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid source SHA" >&2; exit 2; }
test "$(git -C "$root" rev-parse "$source^{commit}")" = "$source"
tree=$(git -C "$root" rev-parse "$source^{tree}")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" show "$source:release/preview-version" > "$tmp/version"
git -C "$root" show "$source:package-lock.json" > "$tmp/package-lock.json"
version=$(cat "$tmp/version")
lock=$(sha256sum "$tmp/package-lock.json" | cut -d' ' -f1)
python3 "$root/scripts/preview-provenance.py" verify "$1" "$version" "$source" "$tree" "$lock" --lock-file "$tmp/package-lock.json"
printf 'Local artifact: PASS (%s, %s)\nRemote CI: DEFERRED (not queried)\nPublication: NO-GO\n' "$version" "$source"
