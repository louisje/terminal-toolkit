#!/usr/bin/env bash
# Run from repository root with an existing verified candidate.
set -euo pipefail
: "${1:?Supply ARTIFACT_DIR}" "${2:?Supply FULL_COMMIT}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export npm_config_logs_dir="$work/logs" npm_config_update_notifier=false
out="$work/new version"
installer=("$BASH" scripts/install.sh)
args=(preview "$1" "$2" "$out")

reject() {
  local message=$1
  shift
  if "${installer[@]}" "$@" >"$work/result" 2>&1 || ! grep -Fq "$message" "$work/result"; then
    cat "$work/result" >&2
    exit 1
  fi
  echo "Rejected as expected: $message"
}

reject NO-GO install production "$1" "$2" "$out"
mkdir "$work/bad"
echo '{}' > "$work/bad/preview-provenance.json"
reject 'Check artifact integrity' install preview "$work/bad" "$2" "$out"
mkdir "$work/bin"
echo -e '#!/bin/sh\necho Darwin' > "$work/bin/uname"
chmod +x "$work/bin/uname"
PATH="$work/bin:$PATH" reject 'Use a Linux' check "${args[@]}"
for missing in node make c++; do
  mkdir "$work/$missing"
  for tool in uname grep git python3 realpath dirname mkdir mktemp rm cp mv cat tar gzip sha256sum cut node npm make cc c++; do
    if [[ $tool != "$missing" ]]; then ln -s "$(command -v "$tool")" "$work/$missing/$tool"; fi
  done
  PATH="$work/$missing" reject "Install $missing " check "${args[@]}"
done
"${installer[@]}" check "${args[@]}"
test ! -e "$out"
"${installer[@]}" install "${args[@]}"
verify() { node "$out/package/bootstrap.cjs" --version; }
version=$(verify)
test -n "$version"
echo "$version"
touch "$out/preserve"
reject 'unused directory' install "${args[@]}"
test -f "$out/preserve"
test "$(verify)" = "$version"
echo 'PASS install and repeat protection'
