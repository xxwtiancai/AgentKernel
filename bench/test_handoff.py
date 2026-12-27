"""An incomplete handoff run must not turn into a speedup claim."""

import unittest

from handoff import ARMS, BATCH, summary


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.meta = dict(blocks=4, batch=BATCH, slots=2, seed=17)
        self.rows = []
        for i in range(self.meta["blocks"]):
            self.rows.append(dict(
                block=i, index=i % 2, order=ARMS if i % 2 else ARMS[::-1],
                base=dict(handoff_ms=2 * (i + 1), solo_ms=5, batch_ms=10, bypass=1),
                candidate=dict(handoff_ms=i + 1, solo_ms=5, batch_ms=9, bypass=0)))

    def test_paired_interval_preserves_blocks(self):
        result = summary(self.meta, self.rows)
        self.assertIn("8.000 | 4.000 | -50.00% [-50.00%, -50.00%]", result)
        self.assertIn("4/4 | 0/4", result)

    def test_reject_incomplete_duplicate_and_invalid_observations(self):
        for incomplete in (self.rows[:-1], [self.rows[0]] * 4):
            with self.assertRaises(ValueError):
                summary(self.meta, incomplete)
        self.rows[2]["base"]["handoff_ms"] = float("nan")
        with self.assertRaises(ValueError):
            summary(self.meta, self.rows)
