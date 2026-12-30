"""The front-page demo must observe real slot handoff in a disposable home."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
EXPECTED = """make build   running
make test    running
make check   waiting
make build   done
make check   running
make test    done
make check   done
3/3 done
"""


class QueueDemoTests(unittest.TestCase):
    def test_queue_and_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            for name in (".zprofile", ".zshenv", "settings.json", "config.toml", "pool.sock"):
                (home / name).write_text("unrelated")
            env = dict(os.environ, HOME=tmp, CLAUDE_CONFIG_DIR=tmp, CODEX_HOME=tmp,
                       ZDOTDIR=tmp, RIPSAW_HOME=tmp, AK_AUTO="0")
            result = subprocess.run([sys.executable, "-I", str(ROOT / "examples/queue_demo.py")],
                                    cwd=home, env=env, check=True, capture_output=True,
                                    timeout=35, text=True)
            self.assertEqual(result.stdout, EXPECTED)
            self.assertEqual(len(list(home.iterdir())), 5)
            for path in home.iterdir():
                self.assertEqual(path.read_text(), "unrelated")

    def test_banner_shows_the_observed_queue(self):
        svg = ET.parse(ROOT / "docs/assets/queue.svg")
        for line in EXPECTED.splitlines()[:-1]:
            command, target, state = line.split()
            row = svg.find(f".//{{*}}g[@id='{target}']")
            self.assertIsNotNone(row)
            self.assertIn("Claude" if target == "test" else "Codex", list(row.itertext()))
            self.assertIn(command + " " + target, list(row.itertext()))
            self.assertIn(state, list(row.itertext()))
        self.assertIn(EXPECTED.splitlines()[-1], list(svg.getroot().itertext()))
