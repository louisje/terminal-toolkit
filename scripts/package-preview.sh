#!/usr/bin/env bash
# Build a Linux preview distribution from a locally built npm tarball and lock.
set -Eeuo pipefail
if test "$#" -ne 5; then
  echo "Usage: $0 npm-tarball sha256 package-lock.json version output-directory" >&2
  exit 2
fi
archive=$(realpath "$1")
expected=$2
lock=$(realpath "$3")
version=$4
mkdir -p "$5"
output=$(realpath "$5")
target="$output/terminal-toolkit-$version-linux-locked.tar.gz"
test ! -e "$target" || { echo "Output already exists: $target" >&2; exit 2; }
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || exit 2
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+$ ]] || exit 2
actual=$(sha256sum "$archive" | cut -d' ' -f1)
test "$actual" = "$expected"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
# Reject links and paths outside the npm package before extracting.
python3 - "$archive" <<'PY'
import tarfile,sys
from pathlib import PurePosixPath
from pathlib import Path
if Path(sys.argv[1]).stat().st_size > 256*1024*1024:
 raise SystemExit('archive exceeds size limit')
with tarfile.open(sys.argv[1], 'r:gz') as t:
 names=set(); total=0
 for m in t:
  p=PurePosixPath(m.name); total+=m.size
  if len(names)>=10000 or total>512*1024*1024:
   raise SystemExit('archive exceeds member limits')
  if not p.parts or p.parts[0]!='package' or p.as_posix()!=m.name.rstrip('/') or '..' in p.parts or m.name in names or not (m.isfile() or m.isdir()):
   raise SystemExit('unsafe tar member: '+m.name)
  names.add(m.name)
PY
tar -xzf "$archive" -C "$scratch"
cp "$lock" "$scratch/package/package-lock.json"
python3 - "$scratch/package" "$version" <<'PY'
from pathlib import Path
import json,sys
p=Path(sys.argv[1]); version=sys.argv[2]
manifest=json.loads((p/'package.json').read_text())
locked=json.loads((p/'package-lock.json').read_text())['packages']['']
for key in ('name','dependencies','optionalDependencies','devDependencies','engines'):
 if manifest.get(key)!=locked.get(key): raise SystemExit('Lock mismatch: '+key)
for f in ['package.json','package-lock.json']:
 x=p/f; j=json.loads(x.read_text()); j['version']=version
 if f=='package.json': j['scripts'].pop('prepare',None)
 else: j['packages']['']['version']=version
 x.write_text(json.dumps(j,indent=2)+'\n')
(p/'PREVIEW-INSTALL.md').write_text("""# Local preview installation

Extract the archive to a new directory. In the package directory run:

    npm ci --omit=dev
    node bootstrap.cjs --mcp

Node.js >=22.19 is required. Native node-pty may require a supported build toolchain. Keep the prior version in a separate directory for rollback. Stop only the preview process and point the MCP client back to the prior directory. The Unix socket default differs from older versions; configure an explicit private socket if needed.

This is a local candidate. Production NO-GO. Sandbox Zod 3 advisories remain open.
""")
PY
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$scratch" -cf - package | gzip -n >"$target"
sha256sum "$target"
