"""Verify the isolated upstream extraction without a network connection."""

import base64
import hashlib
import importlib.util
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "packages/cli/pool/build.py"
spec = importlib.util.spec_from_file_location("pool_build", SOURCE)
pool_build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pool_build)


class SourceVerification(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "upstream.zip"
        self.dest = self.root / "empty"

    def test_verifies_contents_even_when_module_cache_names_match(self):
        name = pool_build.MODULE + "/go.mod"
        data = b"module example.org/local\n"
        lines = f"{hashlib.sha256(data).hexdigest()}  {name}\n"
        expected = "h1:" + base64.b64encode(hashlib.sha256(lines.encode()).digest()).decode()
        with patch.object(pool_build, "SUM", expected):
            with zipfile.ZipFile(self.source, "w") as z:
                z.writestr(name, data + b"// changed")
            with self.assertRaisesRegex(ValueError, "checksum"):
                pool_build.unpack(self.source, self.dest)
            self.assertFalse(self.dest.exists())
            with zipfile.ZipFile(self.source, "w") as z:
                z.writestr(name, data)
            folder = pool_build.unpack(self.source, self.dest)
            self.assertEqual((folder / "go.mod").read_bytes(), data)

    def test_rejects_paths_outside_expected_module(self):
        for path in ("/go.mod", "other/go.mod", pool_build.MODULE + "/../outside",
                     pool_build.MODULE + "/line\nbreak"):
            with self.subTest(name=path):
                with zipfile.ZipFile(self.source, "w") as z:
                    z.writestr(path, b"bad path")
                with self.assertRaisesRegex(ValueError, "archive path"):
                    pool_build.unpack(self.source, self.dest)
                self.assertFalse(self.dest.exists())

    def test_module_metadata_mismatch_stops_before_unpacking(self):
        with (patch.object(pool_build.subprocess, "check_output", return_value=b'{"Sum":"wrong"}'),
              self.assertRaisesRegex(ValueError, "module version or digest")):
            pool_build.build(self.dest / "ak-pool", True, False)
        self.assertFalse(self.dest.exists())
