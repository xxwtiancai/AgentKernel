"""Offline contracts for the two closed-loop development sessions."""

import copy
import unittest

from tools import checks


class CheckTests(unittest.TestCase):
    def setUp(self):
        inputs = {name: (" ".join(checks.QUERIES) + "\n").encode() for name in checks.FILES}
        work = checks.operations(inputs)
        self.lengths = {root: [len(data) for _, data in series] for root, series in work.items()}
        self.meta = {"schema": "checks-v1", "blocks": 1, "profiles": {"direct": {}, "candidate": {}},
                     "seed": 7, "period": checks.PERIOD, "output_bytes": self.lengths}
        jobs = [{"root": root, "index": i, "dispatch_ms": i * 20, "exited_ms": i * 20 + 20,
                 "exit": 0, "output_bytes": length, "verified": True}
                for root in checks.TOOLS for i, length in enumerate(self.lengths[root])]
        self.direct = {"jobs": jobs, "probe_ms": [0.42] * 200, "arm": "direct", "block": 0}
        self.candidate = copy.deepcopy(self.direct)
        self.candidate.update(arm="candidate", pool={"version": "akpool-v1", "policy": "balanced",
                              "receipts": 20, "starts": 20, "inline": 20})

    def test_both_streams_contribute_to_useful_work(self):
        out = checks.summarize(self.meta, [self.direct, self.candidate])
        self.assertEqual(out["by_arm"]["candidate"]["median_units_min"], 6000)
        self.assertEqual(out["candidate_minus_baseline"]["direct"]["units_min_delta_pct"]["estimate"], 0)
        for rows in ([self.direct], [self.candidate, self.direct, self.candidate]):
            with self.assertRaises(ValueError):
                checks.summarize(self.meta, rows)

    def test_partial_command_output_or_receipt_disqualifies_a_timing(self):
        for mutate in (lambda r: r["jobs"][1].update(verified=False),
                       lambda r: r["jobs"][2].update(output_bytes=0),
                       lambda r: r["jobs"][3].update(exit=1),
                       lambda r: r["pool"].update(receipts=None),
                       lambda r: r["pool"].update(inline=0)):
            row = copy.deepcopy(self.candidate)
            mutate(row)
            out = checks.summarize(self.meta, [self.direct, row])
            self.assertNotIn("candidate_minus_baseline", out)
            self.assertEqual(out["by_arm"]["candidate"]["failed_blocks"], 1)

    def test_each_root_must_be_sequential(self):
        self.direct["jobs"][1]["dispatch_ms"] = 19
        with self.assertRaisesRegex(ValueError, "overlapping"):
            checks.measure(self.direct, self.lengths)

    def test_one_receipt_per_invocation_and_no_candidate_arguments(self):
        rows = [{"id": i + 1, "name": str(i), "argv": ["ak", "_exec"], "exit_code": 0,
                 "outcome": "succeeded", "label": str(i % 2)} for i in range(checks.COUNT)]
        checks.validate_receipts(rows, True)
        with self.assertRaises(ValueError):
            checks.validate_receipts(rows[:-1] + [rows[0]], True)
        rows[0]["argv"] = ["private"]
        with self.assertRaises(ValueError):
            checks.validate_receipts(rows, True)
