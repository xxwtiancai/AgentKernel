"""Local checks for source and documentation links."""

import re
import unittest
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class InlineLinks(HTMLParser):
    """GitHub permits inline HTML, including links around images."""

    def __init__(self):
        super().__init__()
        self.targets = []

    def handle_starttag(self, tag, attrs):
        key = {"a": "href", "img": "src", "source": "srcset"}.get(tag)
        if key:
            self.targets.append(dict(attrs).get(key))


class RepositoryTests(unittest.TestCase):
    def test_all_documentation_links_resolve(self):
        paths = set(ROOT.glob("*.md"))
        for directory in ("docs", "examples", "bench", "pool", ".github"):
            paths.update((ROOT / directory).rglob("*.md"))
        for doc in sorted(paths):
            body = doc.read_text(encoding="utf-8")
            html = InlineLinks()
            html.feed(body)
            inline = re.findall(r"\[[^\]]*\]\(([^)]+)\)", body)
            for target in inline + html.targets:
                self.assertTrue(target, f"Missing link target in {doc}")
                if target.startswith(("https://", "#")):
                    continue
                with self.subTest(document=str(doc.relative_to(ROOT)), target=target):
                    path = (doc.parent / target.split("#")[0]).resolve()
                    self.assertIn(ROOT, path.parents)
                    self.assertTrue(path.exists())

    def test_readmes_share_runnable_examples(self):
        english, chinese = [(ROOT / name).read_text(encoding="utf-8")
                            for name in ("README.md", "README.zh-CN.md")]
        blocks = re.compile(r"```sh\n(.*?)\n```", re.DOTALL)
        self.assertTrue(blocks.findall(english))
        self.assertEqual(blocks.findall(english), blocks.findall(chinese))

    def test_readme_art_is_self_contained(self):
        assets = ["agentkernel.svg", "agentkernel-dark.svg", "lock-demo.svg"]
        for doc in ("README.md", "README.zh-CN.md"):
            html = InlineLinks()
            html.feed((ROOT / doc).read_text(encoding="utf-8"))
            for name in assets:
                self.assertTrue(any(link.endswith("/" + name) for link in html.targets), name)
        for name in assets:
            with self.subTest(asset=name):
                root = ET.parse(ROOT / "docs/assets" / name).getroot()
                self.assertTrue(root.findtext("{*}title"))
                self.assertTrue(root.findtext("{*}desc"))
                ids = {e.get("id") for e in root.iter() if e.get("id")}
                for node in root.iter():
                    self.assertNotIn(node.tag.split("}")[-1], {"script", "foreignObject", "image"})
                    for key, value in node.attrib.items():
                        if key.split("}")[-1] == "href":
                            self.assertTrue(value.startswith("#"))
                            self.assertIn(value[1:], ids)

    def test_action_references_are_immutable(self):
        for path in (ROOT / ".github/workflows").glob("*.yml"):
            for uses in re.findall(r"uses:\s+(\S+)", path.read_text()):
                self.assertRegex(uses, r"^[A-Za-z0-9._/-]+@[a-f0-9]{40}$")
