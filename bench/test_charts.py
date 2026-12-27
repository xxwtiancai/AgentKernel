"""Check the link between the paired reports and the bilingual charts."""

import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

import charts


def case():
    def arm(throughput, latency):
        return {"eligible": True, "median_units_min": throughput, "median_full_p95_ms": latency,
                "small_wait_p95_ms": latency, "small_response_p95_ms": latency}

    return {
        "by_arm": {"candidate": arm(100, 3), "tuned": arm(80, 4)},
        "candidate_minus_baseline": {"tuned": {
            "units_min_delta_pct": {"estimate": 7.65, "ci95": [5, 9]},
            "full_p95_delta_pct": {"estimate": 4, "ci95": [-2, 6]},
            "small_wait_p95_delta_pct": {"estimate": -25, "ci95": [-32, -10]},
            "small_response_p95_delta_pct": {"estimate": -25, "ci95": [-31, -15]},
        }},
    }


class ChartTests(unittest.TestCase):
    def setUp(self):
        self.cases = {name: case() for name in charts.INPUTS.values()}

    def test_percentages_come_from_the_paired_report(self):
        rows = charts.results(self.cases)
        self.assertEqual((rows[0].candidate, rows[0].tuned), (100, 80))
        self.assertEqual(rows[0].change, 7.65)
        self.assertIn("+7.65%", charts.comparison(rows, 0))
        self.assertIn("[+5.00, +9.00]", charts.intervals(rows, 1))
        self.assertEqual(charts.number(356.635), "356.64")

    def test_unfinished_work_is_never_charted(self):
        self.cases["stream"]["by_arm"]["tuned"]["eligible"] = False
        with self.assertRaisesRegex(ValueError, "stream has incomplete work"):
            charts.results(self.cases)

    def test_axes_reject_overflow(self):
        self.cases["mixed"]["by_arm"]["candidate"]["median_units_min"] = 401
        with self.assertRaisesRegex(ValueError, "adjust axis"):
            charts.comparison(charts.results(self.cases), 0)
        self.cases["mixed"]["candidate_minus_baseline"]["tuned"]["units_min_delta_pct"]["ci95"] = [5, 50]
        with self.assertRaisesRegex(ValueError, "adjust confidence interval axis"):
            charts.intervals(charts.results(self.cases), 0)

    def test_regenerate_and_check_both_languages(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            charts.update(self.cases, write=True, directory=directory)
            charts.update(self.cases, directory=directory)
            for name in ("benchmarks", "intervals"):
                for suffix in ("", ".zh-CN"):
                    root = ET.parse(directory / f"{name}{suffix}.svg").getroot()
                    self.assertTrue(root.findtext("{*}desc"))
            (directory / "intervals.zh-CN.svg").write_bytes(b"outdated")
            with self.assertRaisesRegex(ValueError, "stale chart intervals.zh-CN.svg"):
                charts.update(self.cases, directory=directory)
