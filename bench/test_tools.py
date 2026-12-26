"""Check concurrency evidence without requiring Rust, Node or a live server."""

import unittest

from tools import verify


class ToolObservations(unittest.TestCase):
    def samples(self):
        return [{"run": 1, "workers": 2, "pid": i % 2, "start": i, "end": i + 2}
                for i in range(6)]

    def test_independent_checks(self):
        m = verify.measure(self.samples(), 1, 2, "playwright")
        self.assertEqual(m["peak_overlap"], 2)
        self.assertEqual(m["distinct_processes"], 2)
        for key, value in (("workers", 3), ("run", 2), ("end", 0), ("end", 8), ("pid", 5)):
            with self.subTest(key=key, value=value):
                bad = self.samples()
                bad[0][key] = value
                with self.assertRaises(ValueError):
                    verify.measure(bad, 1, 2, "playwright")

    def test_cargo_requires_jobserver(self):
        with self.assertRaises(ValueError):
            verify.measure([dict(s, jobserver=False) for s in self.samples()], 1, 2, "cargo")

    def test_same_pool_overlap(self):
        a = {"job_id": 7, "started_ms": 120, "ended_ms": 170}
        b = {"job_id": 8, "started_ms": 125, "ended_ms": 200}
        self.assertEqual(verify.pair_window([a, b]), {"launch_skew_ms": 5, "overlap_ms": 45})
        for other in (a, dict(b, started_ms=171)):
            with self.assertRaises(ValueError):
                verify.pair_window([a, other])
