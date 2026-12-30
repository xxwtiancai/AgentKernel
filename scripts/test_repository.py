"""Local checks for source and documentation links."""

import hashlib
import json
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
        self.images = []

    def handle_starttag(self, tag, attrs):
        key = {"a": "href", "img": "src", "source": "srcset"}.get(tag)
        if key:
            attributes = dict(attrs)
            if tag == "a" and "href" not in attributes and attributes.get("id"):
                # A named destination in a long document has no outgoing URL.
                return
            target = attributes.get(key)
            self.targets.append(target)
            if tag in ("img", "source"):
                self.images.append(target)


class RepositoryTests(unittest.TestCase):
    def test_anchor_destinations_and_links(self):
        html = InlineLinks()
        html.feed('<a id="p01"></a><a id="next" href="#p01">First</a><a href=""></a><a></a>')
        self.assertEqual(html.targets, ["#p01", "", None])

    def test_public_package_entrypoints(self):
        manifest = json.loads((ROOT / "package.json").read_text())
        self.assertEqual(manifest["name"], "agentkernel-scheduler")
        for key, conditions in ((".", ("types", "node")), ("./coordination", ("types", "default"))):
            for condition in conditions:
                target = Path(manifest["exports"][key][condition])
                self.assertTrue((ROOT / target).is_file(), target)
                self.assertTrue(any(target.is_relative_to(folder) for folder in manifest["files"]), target)

    def test_research_snapshot(self):
        research = ROOT / "docs/research"
        # Check against the original survey exports, including the standalone atlas.
        entries = (research / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(entries), 10)
        for entry in entries:
            expected, name = entry.split("  ", 1)
            with self.subTest(document=name):
                self.assertEqual(hashlib.sha256((research / name).read_bytes()).hexdigest(), expected)
        projects = json.loads((research / "AgentKernel-Projects.json").read_text(encoding="utf-8"))
        self.assertEqual(len(projects), 63)
        self.assertEqual(len({entry["repo"] for entry in projects}), len(projects))
        self.assertTrue(all(entry["sources"] for entry in projects))

    def test_all_documentation_links_resolve(self):
        paths = set(ROOT.glob("*.md"))
        for directory in ("docs", "examples", "benchmarks", "packages", "adapters", "integrations", "bindings", ".github"):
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

    def test_translations_share_runnable_examples(self):
        blocks = re.compile(r"```(sh|python|js|javascript)\n(.*?)\n```", re.DOTALL)
        for doc in ("README", "docs/guides/usage", "docs/guides/agents", "docs/api/README"):
            with self.subTest(doc=doc):
                english, chinese = [
                    blocks.findall((ROOT / f"{doc}{suffix}.md").read_text(encoding="utf-8"))
                    for suffix in ("", ".zh-CN")
                ]
                self.assertTrue(english)
                self.assertEqual(english, chinese)
                for language, source in english:
                    if language == "python":
                        compile(source, doc, "exec")

    def test_readmes_link_to_localized_charts_and_icons(self):
        shared = ["queue.svg", "lock-demo.svg", "queue-lab.png"]
        shared += [f"icons/{name}.svg" for name in ("rocket", "book", "chart", "globe", "terminal", "flag")]
        for suffix in ("", ".zh-CN"):
            html = InlineLinks()
            html.feed((ROOT / f"README{suffix}.md").read_text(encoding="utf-8"))
            for name in shared + [f"{kind}{suffix}.svg" for kind in ("handoff", "benchmarks", "intervals")]:
                self.assertTrue(any(link.endswith("/" + name) for link in html.images), name)
                self.assertTrue((ROOT / "docs/assets" / name).is_file())
            report = InlineLinks()
            report.feed((ROOT / f"docs/benchmarks/performance{suffix}.md").read_text(encoding="utf-8"))
            self.assertIn(f"../assets/intervals{suffix}.svg", report.images)

    def test_local_chart_matches_published_two_slot_results(self):
        for suffix in ("", ".zh-CN"):
            report = (ROOT / f"docs/progress{suffix}.md").read_text(encoding="utf-8")
            pairs = re.findall(r"^\| (?:Linux x86-64|macOS arm64) · (?:2|双槽) \| ([\d.]+) → ([\d.]+)",
                               report, re.MULTILINE)
            self.assertEqual(len(pairs), 2)
            chart = ET.parse(ROOT / f"docs/assets/handoff{suffix}.svg")
            labels = [t.text for t in chart.iterfind(".//{*}text")]
            for before, after in pairs:
                self.assertIn(before, labels)
                self.assertIn(after, labels)
                self.assertIn(f"↓ {1 - float(after) / float(before):.2%}", labels)

    def test_readme_art_is_self_contained(self):
        for asset in (ROOT / "docs/assets").rglob("*.svg"):
            with self.subTest(asset=asset.name):
                root = ET.parse(asset).getroot()
                self.assertTrue(root.findtext("{*}title"))
                if asset.parent.name != "icons":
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
