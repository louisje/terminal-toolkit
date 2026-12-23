#!/usr/bin/env python3
"""Seal and verify a locked Preview archive without extracting it."""
import argparse
import hashlib
import json
import re
import tarfile
from pathlib import Path, PurePosixPath

def digest(data):
    return hashlib.sha256(data).hexdigest()

def file_digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def inspect(directory, version, source_lock):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+", version):
        raise ValueError("invalid preview version")
    name = f"terminal-toolkit-{version}-linux-locked.tar.gz"
    archive = directory / name
    if archive.is_symlink() or not archive.is_file() or archive.stat().st_size > 256 * 1024 * 1024:
        raise ValueError("archive exceeds size limit")
    with tarfile.open(archive, "r:gz") as tar:
        names = set()
        total = 0
        for member in tar:
            total += member.size
            if len(names) >= 10000 or total > 512 * 1024 * 1024:
                raise ValueError("archive exceeds member limits")
            path = PurePosixPath(member.name)
            if not path.parts or path.parts[0] != "package" or path.as_posix() != member.name.rstrip("/") or ".." in path.parts or not (member.isfile() or member.isdir()) or member.name in names:
                raise ValueError("unsafe archive member")
            names.add(member.name)
        def read(name):
            member = tar.getmember("package/" + name)
            if not member.isfile() or member.size > 32 * 1024 * 1024:
                raise ValueError("invalid metadata member")
            return tar.extractfile(member).read()
        manifest = json.loads(read("package.json"))
        lock_bytes = read("package-lock.json")
        lock = json.loads(lock_bytes)
        if manifest["version"] != version or lock["version"] != version or lock["packages"][""]["version"] != version:
            raise ValueError("archive version mismatch")
    original = json.loads(source_lock.read_bytes())
    original["version"] = version
    original["packages"][""]["version"] = version
    if lock != original:
        raise ValueError("archive lock differs from source lock")
    return {"archive": name, "archive_sha256": file_digest(archive),
            "archive_lock_sha256": digest(lock_bytes)}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["seal", "verify"])
    parser.add_argument("directory", type=Path)
    parser.add_argument("version")
    parser.add_argument("source")
    parser.add_argument("tree")
    parser.add_argument("source_lock")
    parser.add_argument("--lock-file", required=True, type=Path)
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{40}", args.source) or not re.fullmatch("[0-9a-f]{40}", args.tree) or not re.fullmatch("[0-9a-f]{64}", args.source_lock):
        raise ValueError("invalid source identity")
    if digest(args.lock_file.read_bytes()) != args.source_lock:
        raise ValueError("source lock hash mismatch")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+", args.version):
        raise ValueError("invalid preview version")
    archive_name = f"terminal-toolkit-{args.version}-linux-locked.tar.gz"
    expected_names = {archive_name}
    if args.action == "verify":
        expected_names.update(["preview-provenance.json", "SHA256SUMS"])
    entries = list(args.directory.iterdir())
    if {p.name for p in entries} != expected_names or any(p.is_symlink() or not p.is_file() for p in entries):
        raise ValueError("unexpected or unsafe output entries")
    if args.action == "verify" and any(p.stat().st_size > 65536 for p in entries if p.name != archive_name):
        raise ValueError("metadata exceeds size limit")
    record = {"version": args.version, "source_commit": args.source,
              "source_tree": args.tree, "source_lock_sha256": args.source_lock,
              "source_state": "uncommitted-fixture" if args.fixture else "clean-commit",
              **inspect(args.directory, args.version, args.lock_file)}
    provenance = args.directory / "preview-provenance.json"
    sums = args.directory / "SHA256SUMS"
    if args.action == "seal":
        provenance.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n")
        sums.write_text("".join(f"{file_digest(args.directory / n)}  {n}\n"
                                for n in [record["archive"], provenance.name]))
    else:
        if json.loads(provenance.read_text()) != record:
            raise ValueError("provenance mismatch")
        expected = "".join(f"{file_digest(args.directory / n)}  {n}\n"
                           for n in [record["archive"], provenance.name])
        if sums.read_text() != expected:
            raise ValueError("checksum manifest mismatch")
    print(args.action + " PASS")

if __name__ == "__main__":
    main()
