"""Verify the standalone example and the transcript used in the README."""

import os
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / "examples/lock-demo"
EXPECTED = """build   acquired  target
check   waiting   target
build   released  target
check   acquired  target
check   output    ready
"""


class LockDemoTests(unittest.TestCase):
    def test_illustrated_transcript_matches_output(self):
        root = ET.parse(ROOT / "docs/assets/lock-demo.svg")
        rows = [[span.text for span in row] for row in root.iterfind(".//{*}text")
                if "row" in row.get("class", "").split()]
        self.assertEqual(rows, [line.split() for line in EXPECTED.splitlines()])

    def test_transcript_and_isolation(self):
        with tempfile.TemporaryDirectory() as home:
            sentinel = Path(home) / "pool.sock"
            sentinel.write_text("unrelated")
            result = subprocess.run([DEMO], env=dict(os.environ, RIPSAW_HOME=home), cwd=home,
                                    text=True, capture_output=True, timeout=35, check=True)
            self.assertEqual(result.stdout, EXPECTED)
            self.assertEqual(list(Path(home).iterdir()), [sentinel])
            self.assertEqual(sentinel.read_text(), "unrelated")

    def test_inherited_restrictions_stop_the_demo(self):
        for name in ("AK_ACTIVE", "RIPSAW_ACTIVE", "CODEX_SANDBOX"):
            with self.subTest(name=name):
                result = subprocess.run([DEMO], check=False, env={**os.environ, name: "1"},
                                        text=True, capture_output=True, timeout=10)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")
