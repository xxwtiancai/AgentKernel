"""Offline checks for local release artifacts."""

import hashlib
import io
import posixpath
import re
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import package
import smoke


class PackageTests(unittest.TestCase):
    def test_ci_artifacts_leave_the_release_manifest_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp) / "dist"
            dist.mkdir()
            public = dist / "SHA256SUMS"
            public.write_text("verified release")

            def produce(directory, version):
                for _, _, name in package.targets(version):
                    (directory / name).write_bytes(name.encode())
                return package.checksums(directory, version)

            version = "v0.0.0-ci.0"
            with (patch.object(package, "ROOT", Path(tmp)),
                  patch.object(package, "build", side_effect=produce),
                  redirect_stdout(io.StringIO())):
                package.main(version, repeat=True, directory=dist / "ci")
            smoke.verify_manifest(dist / "ci", version)
            self.assertEqual(public.read_text(), "verified release")
            self.assertEqual(list(dist.glob("*.tar.gz")), [])

    def test_runtime_is_a_separate_complete_three_program_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in package.PROGRAMS:
                (root / name).write_bytes(name.encode())
            path = root / "runtime.tar.gz"
            package.archive(path, root / "ak", backends=root)
            with self.assertRaisesRegex(ValueError, "unexpected"):
                smoke.contents(path)
            data = smoke.contents(path, runtime=True)
            for name in package.PROGRAMS:
                self.assertEqual(data[name], name.encode())
            self.assertIn("licenses/Go.txt", data)
            self.assertIn("THIRD_PARTY_NOTICES.md", data)
            package.archive(path, root / "ak")
            with self.assertRaisesRegex(ValueError, "missing executable"):
                smoke.contents(path, runtime=True)
            (root / "ak-pool").unlink()
            with self.assertRaises(FileNotFoundError):
                package.archive(path, root / "ak", backends=root)

    def test_rebuild_mismatch_cannot_replace_verified_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "dist"
            dest.mkdir()
            old = dest / "SHA256SUMS"
            old.write_text("previous")
            with (patch.object(package, "ROOT", Path(tmp)),
                  patch.object(package, "build", side_effect=["first", "second"]),
                  self.assertRaisesRegex(ValueError, "differ")):
                package.main("v1.2.3", repeat=True)
            self.assertEqual(list(dest.iterdir()), [old])
            self.assertEqual(old.read_text(), "previous")

    def test_archive_set_requires_every_platform_and_matching_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)
            version = "v1.2.3-test"
            names = [f"ak_{version}_{os}_{arch}.tar.gz"
                     for os in ("darwin", "linux") for arch in ("amd64", "arm64")]
            for name in names:
                (dest / name).write_bytes(name.encode())
            sums = dest / "SHA256SUMS"
            sums.write_text(package.checksums(dest, version))
            smoke.verify_manifest(dest, version)
            # A maintainer can attach a source bundle to the release set.
            source = dest / f"AgentKernel-{version}-source.tar.gz"
            source.write_bytes(b"source")
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            sums.write_text(f"{digest}  {source.name}\n" + sums.read_text())
            smoke.verify_manifest(dest, version)
            source.write_bytes(b"changed source")
            with self.assertRaises(ValueError):
                smoke.verify_manifest(dest, version)
            sums.write_text(package.checksums(dest, version))
            (dest / names[0]).write_bytes(b"changed")
            with self.assertRaises(ValueError):
                smoke.verify_manifest(dest, version)
            (dest / names[0]).unlink()
            sums.write_text("\n".join(sums.read_text().splitlines()[1:]) + "\n")
            with self.assertRaises((ValueError, FileNotFoundError)):
                smoke.verify_manifest(dest, version)

    def test_smoke_accepts_only_one_regular_executable(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "test.tar.gz"
            for names, mode, kind, expected in [
                (["test/ak"], 0o644, tarfile.REGTYPE, "mode"),
                (["test/ak"], 0o755, tarfile.SYMTYPE, "unsafe"),
                (["test/ak", "test/ak"], 0o755, tarfile.REGTYPE, "unsafe"),
                (["../ak"], 0o755, tarfile.REGTYPE, "unsafe"),
            ]:
                with self.subTest(names=names, mode=mode, kind=kind):
                    with tarfile.open(archive, "w:gz") as tar:
                        for name in names:
                            info = tarfile.TarInfo(name)
                            info.mode, info.type = mode, kind
                            tar.addfile(info, io.BytesIO())
                    with self.assertRaisesRegex(ValueError, expected):
                        smoke.contents(archive)

    def test_rejects_non_release_input(self):
        for version in ("dev", "../dest", "v2", "v1.0.0 --bad-flag", "v1.0.0/arch"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                package.validate(version)

    def test_archive_is_reproducible_and_executable(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            binary = path / "ak"
            binary.write_bytes(b"fixture")
            archive = path / "ak.tar.gz"
            package.archive(archive, binary)
            files = smoke.contents(archive)
            self.assertEqual(files["ak"], b"fixture")
            for name in ("pool/build.py", "pool/ripsaw.patch", "internal/identity/identity.go"):
                self.assertEqual(files[name], (package.ROOT / "packages/cli" / name).read_bytes())
            self.assertFalse(any(name.startswith("packages/") for name in files))
            self.assertNotIn("ak-pool", files)
            for subdir in ("_server", "_policy"):
                self.assertTrue(any(n.startswith(f"pool/{subdir}/") and n.endswith(".go") for n in files))
            first = hashlib.sha256(archive.read_bytes()).digest()
            binary.touch()
            package.archive(archive, binary)
            self.assertEqual(first, hashlib.sha256(archive.read_bytes()).digest())
            with tarfile.open(archive) as tar:
                self.assertEqual(tar.getmember("ak/ak").mode, 0o755)
                self.assertIn("ak/LICENSE", tar.getnames())
                self.assertIn("ak/README.md", tar.getnames())
                self.assertIn("ak/THIRD_PARTY_NOTICES.md", tar.getnames())
                self.assertIn("ak/licenses/Paseo-Apache-2.0.txt", tar.getnames())
                self.assertIn("ak/examples/Makefile", tar.getnames())
                self.assertIn("ak/examples/replay/mixed.json", tar.getnames())
                for member in tar:
                    self.assertEqual(member.mtime, 0)
                    self.assertEqual(member.uid, 0)
                    self.assertTrue(member.name.startswith("ak/"))
                    self.assertTrue(member.isfile())
                    self.assertFalse(member.name.startswith("/"))
                    self.assertNotIn("..", Path(member.name).parts)
                    self.assertNotIn(".local", Path(member.name).parts)
                    if member.name.endswith(".md"):
                        text = tar.extractfile(member).read().decode()
                        for link in re.findall(r"\[[^\]]*\]\(([^)]+)\)", text):
                            if not link.startswith(("https://", "#")):
                                path = posixpath.join(posixpath.dirname(member.name), link.split("#")[0])
                                self.assertIn(posixpath.normpath(path), tar.getnames())


if __name__ == "__main__":
    unittest.main()
