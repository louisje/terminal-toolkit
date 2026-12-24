import hashlib
import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

SCRIPT = Path(__file__).with_name("preview-provenance.py")
VERSION = "0.7.1-preview.5"
SOURCE = "a" * 40
TREE = "b" * 40

class ProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dir = Path(self.temp.name)
        self.lock = self.dir / "source-lock.json"
        self.original = {"name": "test", "version": "0.7.0",
                         "packages": {"": {"version": "0.7.0"}, "node_modules/x": {"version": "1.0.0"}}}
        self.lock.write_text(json.dumps(self.original))
        self.lock_hash = hashlib.sha256(self.lock.read_bytes()).hexdigest()
        self.out = self.dir / "output"
        self.out.mkdir()
        self.archive = self.out / f"terminal-toolkit-{VERSION}-linux-locked.tar.gz"
        self.pack()

    def pack(self, changed=False, unsafe=False):
        lock = json.loads(self.lock.read_text())
        lock["version"] = lock["packages"][""]["version"] = VERSION
        if changed:
            lock["packages"]["node_modules/x"]["version"] = "9.0.0"
        with tarfile.open(self.archive, "w:gz") as tar:
            for name, data in [("package/package.json", {"name": "test", "version": VERSION}),
                               ("package/package-lock.json", lock)]:
                b = json.dumps(data).encode()
                info = tarfile.TarInfo(name); info.size = len(b)
                tar.addfile(info, BytesIO(b))
            if unsafe:
                info = tarfile.TarInfo("package/../../escape")
                tar.addfile(info, BytesIO(b""))

    def run_script(self, action, source=SOURCE, lock_hash=None, fixture=False):
        args = [sys.executable, str(SCRIPT), action, str(self.out), VERSION, source, TREE,
                lock_hash or self.lock_hash, "--lock-file", str(self.lock)]
        if fixture:
            args.append("--fixture")
        return subprocess.run(args, capture_output=True, text=True)

    def test_seal_and_verify(self):
        self.assertEqual(self.run_script("seal").returncode, 0)
        self.assertEqual(self.run_script("verify").returncode, 0)
        self.assertNotEqual(self.run_script("verify", source="c" * 40).returncode, 0)
        (self.out / "SHA256SUMS").write_text("tampered")
        self.assertNotEqual(self.run_script("verify").returncode, 0)

    def test_lock_and_archive_rejection(self):
        self.assertNotEqual(self.run_script("seal", lock_hash="0" * 64).returncode, 0)
        self.pack(changed=True)
        self.assertNotEqual(self.run_script("seal").returncode, 0)
        self.pack(unsafe=True)
        self.assertNotEqual(self.run_script("seal").returncode, 0)

    def test_rejects_unlisted_files_and_links(self):
        self.assertEqual(self.run_script("seal").returncode, 0)
        extra = self.out / "unexpected"
        extra.write_text("not an authorized asset")
        self.assertNotEqual(self.run_script("verify").returncode, 0)
        extra.unlink()
        sums = self.out / "SHA256SUMS"
        sums.unlink()
        sums.symlink_to(self.lock)
        self.assertNotEqual(self.run_script("verify").returncode, 0)

    def test_fixture_cannot_be_released(self):
        self.assertEqual(self.run_script("seal", fixture=True).returncode, 0)
        self.assertEqual(self.run_script("verify", fixture=True).returncode, 0)
        self.assertNotEqual(self.run_script("verify").returncode, 0)

class PackagingTests(unittest.TestCase):
    def test_package_guards(self):
        script = SCRIPT.with_name("package-preview.sh")
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            lock = {"name": "test", "version": "0.7.0",
                    "packages": {"": {"name": "test", "version": "0.7.0"}}}
            manifest = {"name": "test", "version": "0.7.0", "scripts": {"prepare": "build"}}
            lockfile = d / "package-lock.json"
            lockfile.write_text(json.dumps(lock))
            archive = d / "input.tgz"
            def pack(unsafe=False):
                with tarfile.open(archive, "w:gz") as tar:
                    data = json.dumps(manifest).encode()
                    member = tarfile.TarInfo("package/package.json")
                    member.size = len(data)
                    tar.addfile(member, BytesIO(data))
                    if unsafe:
                        tar.addfile(tarfile.TarInfo("package/../../escape"), BytesIO(b""))
                return hashlib.sha256(archive.read_bytes()).hexdigest()
            def run(checksum, version, output):
                return subprocess.run(["bash", str(script), str(archive), checksum,
                                       str(lockfile), version, str(d / output)],
                                      capture_output=True, text=True)
            checksum = pack()
            self.assertNotEqual(run("0" * 64, VERSION, "bad-hash").returncode, 0)
            self.assertNotEqual(run(checksum, "0.7.0", "bad-version").returncode, 0)
            self.assertEqual(run(checksum, VERSION, "good").returncode, 0)
            self.assertNotEqual(run(checksum, VERSION, "good").returncode, 0)
            checksum = pack(unsafe=True)
            self.assertNotEqual(run(checksum, VERSION, "unsafe").returncode, 0)
            with tarfile.open(archive, "w:gz") as tar:
                for _ in range(2):
                    tar.addfile(tarfile.TarInfo("package/package.json"), BytesIO(b""))
            checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertNotEqual(run(checksum, VERSION, "duplicate").returncode, 0)
            lock["packages"][""]["name"] = "other"
            lockfile.write_text(json.dumps(lock))
            checksum = pack()
            self.assertNotEqual(run(checksum, VERSION, "bad-lock").returncode, 0)

if __name__ == "__main__":
    unittest.main()
