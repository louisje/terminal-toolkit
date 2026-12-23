#!/usr/bin/env bash
set -Eeuo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
test "$#" = 2 || { echo "Usage: prepare-preview.sh FULL_COMMIT OUTPUT_DIR" >&2; exit 2; }
source=$1
[[ "$source" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid source SHA" >&2; exit 2; }
test "$(git rev-parse HEAD)" = "$source" || { echo "HEAD mismatch" >&2; exit 1; }
test -z "$(git status --porcelain --untracked-files=normal)" || { echo "Clean checkout required" >&2; exit 1; }
out=$(realpath -m "$2")
case "$out/" in "$root/"*) echo "Output must be outside checkout" >&2; exit 1;; esac
test ! -e "$out" || { echo "Output already exists" >&2; exit 1; }
tree=$(git rev-parse 'HEAD^{tree}')
parent=$(dirname "$out")
mkdir -p "$parent"
tmp=$(mktemp -d "$parent/.preview.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/source" "$tmp/output"
git archive "$source" | tar -xf - -C "$tmp/source"
cd "$tmp/source"
unset NODE_OPTIONS NODE_PATH
version=$(cat release/preview-version)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+$ ]] || { echo "Invalid preview version" >&2; exit 1; }
lock=$(sha256sum package-lock.json | cut -d' ' -f1)
npm ci --no-audit --no-fund
npm run build
python3 -B scripts/preview_provenance_test.py
node --test test/preview-workflow.test.mjs
test "$(sha256sum package-lock.json | cut -d' ' -f1)" = "$lock" || { echo "Source lock changed" >&2; exit 1; }
mkdir "$tmp/pack"
npm pack --ignore-scripts --pack-destination "$tmp/pack" --json > "$tmp/pack.json"
archive=$(find "$tmp/pack" -maxdepth 1 -name '*.tgz' -type f)
test -n "$archive"
digest=$(sha256sum "$archive" | cut -d' ' -f1)
bash scripts/package-preview.sh "$archive" "$digest" package-lock.json "$version" "$tmp/output"
python3 scripts/preview-provenance.py seal "$tmp/output" "$version" "$source" "$tree" "$lock" --lock-file package-lock.json
python3 scripts/preview-provenance.py verify "$tmp/output" "$version" "$source" "$tree" "$lock" --lock-file package-lock.json
mkdir "$tmp/install"
tar -xzf "$tmp/output/terminal-toolkit-$version-linux-locked.tar.gz" -C "$tmp/install"
(
  cd "$tmp/install/package"
  npm ci --offline --omit=dev --no-audit --no-fund
  npm ls --omit=dev --all > /dev/null
  test "$(node bootstrap.cjs --version)" = "terminal-toolkit v$version"
)
mv -T --no-clobber "$tmp/output" "$out"
test ! -e "$tmp/output" || { echo "Output appeared during build" >&2; exit 1; }
