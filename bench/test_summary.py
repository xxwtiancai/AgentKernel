"""Check the figures rendered into the performance job summary."""

import unittest

import summary


class SummaryTests(unittest.TestCase):
    def test_units_and_intervals(self):
        self.assertEqual(summary.delta({"full_delta_ms": {"estimate": .025}}, "full"), "+0.025 ms")
        metric = {"rate_delta_pct": {"estimate": 2, "ci95": [-.5, 7]}}
        self.assertEqual(summary.delta(metric, "rate"), "+2.000% [-0.500, +7.000]")

    def test_failed_control_stays_in_the_table_without_a_timing(self):
        arms = {"direct": {"complete_blocks": 0}, "candidate": {"complete_blocks": 10}}
        report = {"blocks": 10, "cases": {"locks": {"by_arm": arms}}}
        row, = (s for s in summary.render([report]) if s.startswith("| locks"))
        self.assertIn("10 of 10 / 0 of 10", row)
        self.assertEqual(row.count("—"), 4)
        self.assertNotIn("%", row)
