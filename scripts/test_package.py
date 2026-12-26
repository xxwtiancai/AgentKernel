"""Offline checks for local release artifacts."""

import hashlib
import posixpath
import re
import tarfile
import tempfile
import unittest
from pathlib import Path

import package


class PackageTests(unittest.TestCase):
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
            first = hashlib.sha256(archive.read_bytes()).digest()
            binary.touch()
            package.archive(archive, binary)
            self.assertEqual(first, hashlib.sha256(archive.read_bytes()).digest())
            with tarfile.open(archive) as tar:
                self.assertEqual(tar.getmember("ak/ak").mode, 0o755)
                self.assertIn("ak/LICENSE", tar.getnames())
                self.assertIn("ak/README.md", tar.getnames())
                self.assertIn("ak/THIRD_PARTY_NOTICES.md", tar.getnames())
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
