"""Regression checks for explicit scheduler comparisons."""

import collections
import csv
import itertools
import unittest
from pathlib import Path

import auto_projects
import local_schedulers as schedulers


class SchedulerTests(unittest.TestCase):
    def test_all_orderings_are_balanced(self):
        schedule = list(schedulers.schedule(10, 184953))
        orders = [[arm for b, arm in schedule if b == i] for i in range(10)]
        for order in orders:
            self.assertCountEqual(order, schedulers.ARMS)
        for position in zip(*orders):
            self.assertCountEqual(position, schedulers.ARMS * 2)
        adjacent = collections.Counter(pair for order in orders for pair in zip(order, order[1:]))
        self.assertEqual(adjacent, {k: 2 for k in itertools.permutations(schedulers.ARMS, 2)})

    def test_server_descendants_and_client_counted_once(self):
        listing = b"10 1 7\n11 10 12\n12 11 100\n20 1 25\n21 20 4\n40 1 800\n"
        self.assertEqual(auto_projects.tree_rss(listing, [10, 12, 20]), 148)

    def test_same_argv_in_every_arm(self):
        tools = dict(ak="ak", ripsaw="ripsaw", hostslot="hostslot")
        for i in range(9):
            _, args = auto_projects.task("mixed", i, "/tmp/output with spaces")
            for arm in schedulers.ARMS:
                cmd = schedulers.command(tools, arm, i, args)
                self.assertEqual(cmd[-len(args)-1:], ["go", *args])
                if arm == "hostslot":
                    self.assertIn("background", cmd)
                    self.assertIn("claude" if i == 8 else "codex", cmd)

    def test_receipts_must_correspond_to_the_actual_client(self):
        proof = {"client": "hostslot", "same_server": True, "mode": "daemon", "receipts": [
            dict(source="claude" if i == 8 else "codex", outcome="ok", exitCode=0) for i in range(9)
        ]}
        schedulers.audit("hostslot", proof)
        for key, value in (("mode", "fallback"), ("client", "direct"), ("same_server", False),
                           ("receipts", proof["receipts"][:-1])):
            with self.assertRaises(ValueError):
                schedulers.audit("hostslot", {**proof, key: value})

    def test_published_observations(self):
        root = Path(__file__).resolve().parents[1]
        expected = []
        for platform in ("linux", "macos"):
            path = root / "benchmarks" / "results" / "schedulers" / f"{platform}.csv"
            with path.open(encoding="utf-8") as stream:
                records = list(csv.DictReader(stream))
            self.assertEqual([(int(r["block"]), r["arm"]) for r in records],
                             list(schedulers.schedule(10, 184953)))
            for metric in auto_projects.METRICS:
                values = {a: [float(r[metric]) for r in records if r["arm"] == a]
                          for a in schedulers.ARMS}
                normal = auto_projects.paired_metric(values, 184953, 10, candidate="ak")
                background = auto_projects.paired_metric(values, 184953, 10, candidate="background")
                cells = [f"{normal[a]:.3f}" for a in schedulers.ARMS]
                for source, control in ((normal, "hostslot"), (normal, "ripsaw"), (background, "ak")):
                    delta, lo, hi = source["vs_" + control]
                    cells.append(f"{delta:.2f}% [{lo:.2f}, {hi:.2f}]")
                expected.append(cells)
        for name in ("scheduler-comparison.md", "scheduler-comparison.zh-CN.md"):
            lines = (root / "docs/benchmarks" / name).read_text(encoding="utf-8").splitlines()
            observed = [line.removesuffix(" |").split(" | ")[1:] for line in lines
                        if line.startswith("| ") and "% [" in line]
            self.assertEqual(observed, expected)

    def test_paired_metrics_keep_each_control(self):
        values = dict(direct=[10, 20], hostslot=[20, 40], ripsaw=[2, 4], ak=[8, 16])
        result = auto_projects.paired_metric(values, 42, 2, candidate="ak")
        self.assertEqual(result["vs_direct"], [-20] * 3)
        self.assertEqual(result["vs_hostslot"], [-60] * 3)
        self.assertEqual(result["vs_ripsaw"], [300] * 3)
