"""Local checks for source and documentation links."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class RepositoryTests(unittest.TestCase):
    def test_all_documentation_links_resolve(self):
        paths = set(ROOT.glob("*.md"))
        for directory in ("docs", "examples", "bench", "pool", ".github"):
            paths.update((ROOT / directory).rglob("*.md"))
        for doc in sorted(paths):
            for target in re.findall(r"\[[^\]]*\]\(([^)]+)\)", doc.read_text(encoding="utf-8")):
                if target.startswith(("https://", "#")):
                    continue
                with self.subTest(document=str(doc.relative_to(ROOT)), target=target):
                    path = (doc.parent / target.split("#")[0]).resolve()
                    self.assertIn(ROOT, path.parents)
                    self.assertTrue(path.exists())

    def test_action_references_are_immutable(self):
        for path in (ROOT / ".github/workflows").glob("*.yml"):
            for uses in re.findall(r"uses:\s+(\S+)", path.read_text()):
                self.assertRegex(uses, r"^[A-Za-z0-9._/-]+@[a-f0-9]{40}$")
