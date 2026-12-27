"""Fast, offline checks for the benchmark and statistics."""

import io
import json
import random
import subprocess
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

import benchmark
import report


class HarnessTests(unittest.TestCase):
    def test_progress_never_interleaves_with_report_json(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        with (patch.dict("os.environ", AK_BENCH_PROGRESS="1"),
              redirect_stdout(stdout), redirect_stderr(stderr)):
            rows = benchmark.schedule(["mixed"], ["candidate", "stock"], 2, 42)
            next(rows)
            self.assertEqual(stderr.getvalue(), "")  # one arm is still outstanding
            list(rows)
        self.assertEqual(stdout.getvalue(), "")
        self.assertIn("1/2 blocks", stderr.getvalue())
        self.assertIn("2/2 blocks", stderr.getvalue())

    def test_complete_randomized_blocks(self):
        def schedule():
            return list(benchmark.schedule(["mixed", "wait"], benchmark.ARMS, 4, 42))

        rows = schedule()
        self.assertEqual(rows, schedule())
        self.assertEqual(len(rows), len(set(rows)))
        self.assertEqual(set(rows), {(b, c, a) for b in range(4)
                                     for c in ("mixed", "wait") for a in benchmark.ARMS})

    def test_all_arms_get_identical_payloads(self):
        tools = {"ripsaw": "/path with spaces/ripsaw", "ak": "/path with spaces/ak"}
        for _, jobs in benchmark.TRACES.values():
            for job in jobs:
                expected = benchmark.command("direct", job, tools)
                for arm in benchmark.ARMS:
                    argv = benchmark.command(arm, job, tools)
                    self.assertEqual(expected, argv[-len(expected):])
                    if job.lock and arm in benchmark.POOLED:
                        self.assertIn("--lock" if arm.startswith("ak") else "--max-job", argv)

    def test_cross_process_clocks_and_redaction(self):
        with patch.dict("os.environ", RIPSAW_ACTIVE="1", TEST_ENV_SECRET="hidden"):
            result = benchmark.trial("mixed", "direct", {})
        self.assertEqual(len(result["probe_ms"]), 100)
        self.assertNotIn("hidden", json.dumps(result))
        for row in result["jobs"]:
            self.assertIsNone(row["error"])
            self.assertLessEqual(row["dispatched_ms"], row["entered_ms"])
            self.assertLessEqual(row["entered_ms"], row["finished_ms"])
            self.assertLessEqual(row["finished_ms"], row["exited_ms"])

    def test_unfinished_jobs_never_spun_up(self):
        result = benchmark.execute("direct", benchmark.Job("a"), {}, 0, {})
        self.assertEqual(result["error"], "not_started")
        self.assertIsNone(result["exit"])

    def test_workload_deadlines_are_not_per_arm(self):
        self.assertEqual(benchmark.deadline({}), 12)
        self.assertEqual(benchmark.deadline({"binary": "/path/binary"}), 30)

    def test_prebuilt_test_arguments_reach_all_arms(self):
        tools = {"ak": "ak", "ripsaw": "ripsaw", "binary": "/path with spaces/suite.test",
                 "tests": {"a": "TestExpensive", "b": "TestSmall"}}
        expected = [tools["binary"], "TestExpensive", "3"]
        for arm in benchmark.ARMS:
            argv = benchmark.command(arm, benchmark.Job("a", units=3), tools)
            self.assertEqual(argv[-3:], expected)

    def test_native_timeout_stops_the_campaign(self):
        with (patch("subprocess.run", side_effect=subprocess.TimeoutExpired("worker", 30)),
              self.assertRaisesRegex(RuntimeError, "campaign stopped")):
            benchmark.execute("direct", benchmark.Job("a", units=1),
                              {"binary": "/not-run", "tests": {"a": "TestHeavy"}},
                              benchmark.now(), {"HOME": "/tmp"})

    def test_missing_and_duplicate_admissions(self):
        lines = ["1 recv job=2", "5 start job=2", "7 sample balance=-1", "8 start job=3"]
        rows = [{"error": None, "run": n} for n in (2, 2, 3)]
        pool = benchmark.annotate(lines, {"pool_version": "v", "accounting": "test"}, rows)
        self.assertEqual(pool["starts_before_sample"], 1)
        self.assertEqual(pool["min_sample_balance"], -1)
        self.assertEqual(rows[0]["pool_queue_launch_ms"], 4)
        self.assertEqual(rows[1]["error"], "duplicate_run")
        self.assertEqual(rows[2]["error"], "missing_admission")


class ReportTests(unittest.TestCase):
    def test_partial_pairs_are_rejected_before_resampling(self):
        for a, b in (([], []), ([2, 3], [1]), ([2], [1, 2])):
            with self.assertRaisesRegex(ValueError, "equal nonempty"):
                report.paired_metric("units_min", a, b, random.Random(1))

    def test_seeded_paired_intervals_are_stable(self):
        left = [64, 8, 2, 7, 2, 10, 90, 11, 39, 42, 54, 18, 9, 2, 13, 3, 17, 3, 19, 21, 9, 10]
        right = [3, 2, 4, 1, 12, 2, 6, 8, 54, 87, 13, 14, 39, 28, 11, 12, 9, 77, 62, 41, 12, 6]
        rng = random.Random(936)
        for name, expected, bounds in (
            ("units_min", -3.409, [-50.862, 88.889]),
            ("small_wait_ms", -16.883, [-51.724, 66.667]),
            ("probe_p95_ms", 0, [-15, 5]),
        ):
            with self.subTest(name=name):
                self.assertEqual(report.paired_metric(name, left, right, rng)[1],
                                 {"estimate": expected, "ci95": bounds})

    def setUp(self):
        self.manifest = {"schema": 1, "blocks": 2, "seed": 7, "arms": ["direct", "ak"],
                         "cases": {"fanout": {"jobs": [{}] * 11}}}
        self.trials = []
        for block in (0, 1):
            for arm in ("direct", "ak"):
                wait = (block + 1) * (10 if arm.startswith("ak") else 20)
                job = {"error": None, "exit": 0, "wait_ms": wait,
                       "exited_ms": 120 if arm.startswith("ak") else 100}
                self.trials.append({"block": block, "case": "fanout", "arm": arm,
                                    "jobs": [job.copy() for _ in range(11)],
                                    "probe_ms": [0.01] * 95 + [10] * 5})

    def test_block_resampling_and_guardrails(self):
        result = report.summarize(self.manifest, reversed(self.trials))["cases"]["fanout"]
        self.assertEqual(result["by_arm"]["ak"]["median_probe_p95_ms"], 0.01)
        self.assertEqual(result["by_arm"]["ak"]["small_wait_p95_ms"], 20)
        delta = result["ak_minus_baseline"]["direct"]
        self.assertEqual(delta["small_wait_p95_delta_pct"]["ci95"], [-50, -50])
        self.assertEqual(delta["probe_p95_delta_ms"]["estimate"], 0)
        self.assertFalse(any(delta["guardrails"].values()))

    def test_fast_failures_receive_no_speed_comparison(self):
        self.trials[0]["jobs"][0].update(exit=None, error="timeout", exited_ms=1)
        result = report.summarize(self.manifest, self.trials)["cases"]["fanout"]
        self.assertEqual(result["ak_minus_baseline"], {})
        self.assertEqual(result["by_arm"]["direct"], {
            "jobs": 22, "completed": 21, "failures": {"timeout": 1}, "complete_blocks": 1,
        })

    def test_fanout_arrival_order_and_go_counts(self):
        self.manifest["suite"] = "sync"
        self.manifest["cases"]["fanout"]["jobs"] = [{"units": 1}] * 11
        for trial in self.trials:
            for index, job in enumerate(trial["jobs"]):
                job.update(entered_ms=job["wait_ms"] + (40 if index == 10 else 0),
                           finished_ms=99, run=index+1 if trial["arm"] == "ak" else 0,
                           tests_passed=1)
        self.trials[3]["jobs"][10]["run"] = 2
        self.trials[3]["jobs"][1]["run"] = 11
        data = report.summarize(self.manifest, self.trials)["cases"]["fanout"]["by_arm"]["ak"]
        self.assertEqual(data["tests_passed"], 22)
        self.assertEqual(data["small_received_last"], 1)
        self.assertEqual(data["small_response_p95_ms"], 80)
        self.assertEqual(data["small_entered_before_last_background_exit"], 2)
        self.trials[0]["jobs"][3]["tests_passed"] = 0
        with self.assertRaises(ValueError):
            report.summarize(self.manifest, self.trials)

    def test_reject_incomplete_or_inconsistent_data(self):
        for trials in (self.trials[:-1], self.trials * 2,
                       [dict(self.trials[0], probe_ms=[0])] + self.trials[1:]):
            with self.assertRaises(ValueError):
                report.summarize(self.manifest, trials)
        self.trials[0]["jobs"][0]["exit"] = 1
        with self.assertRaises(ValueError):
            report.summarize(self.manifest, self.trials)


class SessionComparison(unittest.TestCase):
    def test_session_arm_uses_explicit_grouping(self):
        args = benchmark.command("ak_session", benchmark.Job("B"), {"ak": "/ak"})
        self.assertIn("--group-by=session", args)
        self.assertIn("B", args)
        self.assertIn("ak_session", benchmark.POOLED)


if __name__ == "__main__":
    unittest.main()
