"""Checks for real-project routing, receipts, pairing and resource units."""

import itertools
import unittest
from unittest.mock import patch

import auto_projects as projects


class ProjectTests(unittest.TestCase):
    def test_balanced_blocks(self):
        rows = list(projects.schedule(18, 4712))
        for name in projects.CASES:
            orders = [tuple(a for i, case, a in rows if i == b and case == name) for b in range(18)]
            self.assertCountEqual(orders, list(itertools.permutations(projects.ARMS)) * 3)
        self.assertEqual(len(rows), 18 * len(projects.CASES) * 3)

    def test_reject_mismatched_runners(self):
        meta = dict(seed=1, projects=projects.PROJECTS, blocks=6, candidate="abc",
                    host=["Linux", "x86_64", 4], clients={"adaptive": "v2"}, go="stable")
        for other in (meta, dict(meta, seed=2, candidate="xyz"),
                      dict(meta, seed=2, host=["Darwin", "arm64", 3])):
            with patch.object(projects, "load", side_effect=[(meta, {}), (other, {})]):
                with self.assertRaises(ValueError):
                    projects.summarize(["first", "second"])

    def test_short_session_and_route(self):
        row = dict(task=8, project="sync", offset_ms=80, dispatched_ms=81, exited_ms=200,
                   trace=["ak auto: agent=claude tool=go mode=local waited_ms=24 "
                          "policy=balanced limit=3 yields=0 GOMAXPROCS=1"],
                   verified=["TestDo", 1])
        self.assertEqual(projects.validate_job("mixed", "adaptive", 8, row)["waited_ms"], "24")
        for arm in ("direct", "current"):
            with self.assertRaises(ValueError):
                projects.validate_job("mixed", arm, 8, row)
        for bad in (dict(task=1), dict(trace=[]), dict(verified=["TestDo", 0]),
                    dict(exited_ms=float("nan")), dict(offset_ms=0)):
            with self.assertRaises(ValueError):
                projects.validate_job("mixed", "adaptive", 8, {**row, **bad})

    def test_host_windows(self):
        samples = [(0, 100, 10, 0), (100, 140, 30, 2048), (200, 180, 30, 0)]
        projects.validate_samples(samples, 200)
        self.assertEqual(projects.peaks(samples), (75, 2))
        with self.assertRaises(ValueError):
            projects.validate_samples(samples, 201)
        with self.assertRaises(ValueError):
            projects.validate_samples(samples + [(250, 185, 99, 0)], 250)

    def test_mixed_work(self):
        self.assertEqual([i for i in range(9) if projects.is_build("mixed", i)], [0, 1, 4, 5])
        for i in (0, 1, 4, 5):
            self.assertIn("-overlay", projects.task("mixed", i, "binary")[1])
            self.assertNotIn("-overlay", projects.task("build", i, "binary")[1])
        self.assertEqual(projects.expected("mixed", 3), ("TestFiniteQueuesDrain", 5))
