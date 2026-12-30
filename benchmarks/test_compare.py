"""Deterministic contracts for paired measurements. No service is started."""

import argparse
import copy
import unittest
from dataclasses import replace

import benchmark as b
import compare as c


class ComparisonTests(unittest.TestCase):
    def test_payload_vector_unchanged(self):
        tools = {"ak": "/app/ak", "ripsaw": "/app/ripsaw"}
        job = b.Job("b", units=1)
        original = b.command("ak_session", job, tools)
        special = b.command("ak_session", job, tools, ak_options=("--interactive",))
        self.assertNotIn("--interactive", original)
        self.assertEqual([s for s in special if s != "--interactive"], original)
        self.assertEqual(original[original.index("--") + 1:], b.command("direct", job, tools))

    def test_busy_samples_use_payload_not_startup(self):
        rows = [{"entered_ms": 206, "finished_ms": 210, "exited_ms": 213},
                {"entered_ms": 208, "finished_ms": 214, "exited_ms": 216}]
        stats = c.probe_stats(rows, list(range(108)), 2)
        self.assertEqual(stats["opening_p95_ms"], 94)
        self.assertEqual(stats["full_p95_ms"], 102)
        self.assertEqual(stats["busy_p95_ms"], 106)
        self.assertEqual(stats["busy_n"], 4)
        self.assertEqual(stats["opening_busy_n"], 0)
        self.assertEqual(stats["late_n"], 8)
        self.assertEqual(stats["overlap_ms"], 2)
        with self.assertRaises(ValueError):
            c.probe_stats(rows, list(range(107)), 2)

    def test_opening_can_be_longer_than_trial(self):
        rows = [{"entered_ms": 0, "finished_ms": 4, "exited_ms": 5}]
        stats = c.probe_stats(rows, [1] * 3 + [5] * 97, 2)
        self.assertEqual(stats["full_n"], 3)
        self.assertEqual(stats["opening_p95_ms"], 5)
        self.assertEqual(stats["full_p95_ms"], 1)
        self.assertEqual(stats["busy_n"], 2)

    def test_short_request_is_last(self):
        for name in ("interact", "fanout"):
            _, jobs = c.CASES[name]
            self.assertEqual({job.root for job in jobs[:-1]}, {"a", "b"} if name == "interact" else {"a"})
            self.assertEqual(jobs[-1].root, "b")
            self.assertGreater(jobs[-1].offset_ms, 0)

    def test_dedicated_foreground_control_changes_only_the_label(self):
        profile = {"client":"session", "foreground_account":True}
        for case in ("fanout","interact"):
            jobs = c.CASES[case][1]
            row = c.scheduled_job(case,profile,jobs[-1],True)
            self.assertEqual(replace(row,root=jobs[-1].root),jobs[-1])
            self.assertEqual(row.root, "foreground" if case=="interact" else "b")
            self.assertIs(c.scheduled_job(case,profile,jobs[0],False),jobs[0])

    def test_stream_repeats_mixed_payloads(self):
        jobs = c.CASES["stream"][1]
        self.assertEqual(len(jobs), 8)
        for i, job in enumerate(jobs):
            self.assertEqual(job.offset_ms, (i // 2) * 200)
            self.assertEqual(replace(job, offset_ms=0), b.TRACES["mixed"][1][i % 2])

    def test_fair_profile_controls(self):
        args = argparse.Namespace(cpus=2, max_live=2, sample_ms=50, stock_sample_ms=None,
                                  tuned_sample_ms=100, candidate_sample_ms=None,
                                  candidate_host_idle=None, candidate_group_by="session",
                                  previous_group_by="project", interactive=True,
                                  pool_binary="ak-pool", alternate_ak=None, candidate_flag=[],
                                  alternate_flag=["--transport=cli"], alternate_serve_flag=[], alternate_sample_ms=None,
                                  candidate_serve_flag=["--ak-interactive=true"])
        profiles = {arm: c.profile_for(arm, args) for arm in c.ARMS}
        self.assertEqual(profiles["previous"]["client"], "ak")
        self.assertEqual(profiles["stock"]["client"], "session")
        self.assertTrue(profiles["stock"]["host_idle"])
        self.assertFalse(profiles["tuned"]["host_idle"])
        self.assertEqual(profiles["tuned"]["sample_ms"], 100)
        self.assertEqual(c.policy(profiles["candidate"]), "balanced")
        self.assertEqual(profiles["candidate"]["serve_flags"], profiles["alternate"]["serve_flags"])
        args.alternate_sample_ms = 500
        self.assertEqual(c.profile_for("alternate", args)["sample_ms"], 500)
        self.assertIn("--sample=500ms", c.profile_for("alternate", args)["serve_flags"])
        self.assertEqual(c.profile_for("candidate", args)["sample_ms"], 50)
        args.alternate_serve_flag = ["--ak-nice=0"]
        self.assertIn("--ak-nice=0", c.profile_for("alternate", args)["serve_flags"])
        self.assertNotIn("--ak-nice=0", c.profile_for("candidate", args)["serve_flags"])
        for sample in (50,100,200,500):
            arm = profiles[f"tune{sample}"]
            self.assertEqual(arm["sample_ms"],sample)
            self.assertFalse(arm["host_idle"])
            self.assertEqual(arm["client"],"session")
            self.assertIn(f"--sample={sample}ms",arm["serve_flags"])
        self.assertTrue(profiles["tuned_fg"]["foreground_account"])
        self.assertFalse(profiles["tuned_fg"]["host_idle"])
        self.assertTrue(profiles["candidate"]["interactive"])
        self.assertFalse(profiles["alternate"]["interactive"])
        args.candidate_serve_flag.append("--ak-burst=false")
        self.assertEqual(c.policy(c.profile_for("candidate", args)), "strict")
        args.pool_binary = None
        self.assertFalse(c.profile_for("candidate", args)["host_idle"])


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.meta = {"schema": "compare-v1", "seed": 11, "blocks": 2,
                     "cases": {"mixed": c.case_spec("mixed")},
                     "profiles": {"direct": {"client": "direct"},
                                  "candidate": {"client": "ak_session", "server": "ripsaw",
                                                "cpus": 2, "max_live": 2, "sample_ms": 50,
                                                "host_idle": False}}}
        self.rows = []
        for block in (0, 1):
            for arm in self.meta["profiles"]:
                controlled = arm == "candidate"
                elapsed = 225 if controlled else 250
                jobs = [{"entered_ms": 45, "finished_ms": 200, "dispatched_ms": 2,
                         "run": 0, "exited_ms": elapsed, "wait_ms": 45, "error": None,
                         "exit": 0} for _ in (0, 1)]
                row = {"block": block, "arm": arm, "jobs": jobs, "case": "mixed",
                       "probe_ms": [1.2 if controlled else 1.0] * ((elapsed + 1) // 2)}
                if controlled:
                    row["pool"] = {"sample_ms": 50, "cpus": 2, "max_live": 2, "initial_host_idle": None,
                                   "accounting": "session", "disk": "observe", "starts_before_sample": 2,
                                   "version": "v0.5.7", "starts": 2}
                    for i, job in enumerate(jobs):
                        job.update(run=i+1, pool_queue_launch_ms=2)
                self.rows.append(row)

    def test_faster_work_must_not_hide_latency_loss(self):
        summary = c.summarize(self.meta, self.rows)
        self.assertEqual(summary, c.summarize(self.meta, reversed(self.rows)))
        comp = summary["cases"]["mixed"]["candidate_minus_baseline"]["direct"]
        self.assertEqual(comp["elapsed_delta_pct"]["ci95"], [-10, -10])
        self.assertEqual(comp["full_p95_delta_pct"]["ci95"], [20, 20])
        self.assertTrue(comp["guardrails"]["units_min"])
        self.assertFalse(comp["guardrails"]["full_p95_ms"])
        self.assertFalse(comp["guardrails_ci95"]["busy_p95_ms"])

    def test_missing_busy_observations_are_ineligible(self):
        comp = c.paired([{"busy_p95_ms": None}], [{"busy_p95_ms": 0.1}], 1)
        self.assertFalse(comp["guardrails"]["busy_p95_ms"])

    def test_guardrail_decisions_precede_publication_rounding(self):
        for a, control, passed in ((105, 100, True), (105.0003, 100, False),
                             (0.25, 0.2, True), (0.2503, 0.2, False)):
            with self.subTest(a=a, control=control):
                comp = c.paired([{"full_p95_ms": a}] * 2, [{"full_p95_ms": control}] * 2, 7)
                self.assertEqual(comp["guardrails"]["full_p95_ms"], passed)
                self.assertEqual(comp["guardrails_ci95"]["full_p95_ms"], passed)

    def test_absolute_floor_for_tiny_probe_baseline(self):
        for row in self.rows:
            sample = 0.24 if row["arm"] == "candidate" else 0.20
            row["probe_ms"] = [sample] * len(row["probe_ms"])
        comp = c.summarize(self.meta, self.rows)["cases"]["mixed"]["candidate_minus_baseline"]["direct"]
        self.assertEqual(comp["full_p95_delta_ms"]["estimate"], .04)
        self.assertTrue(comp["guardrails_ci95"]["busy_p95_ms"])

    def test_failed_arm_not_eligible(self):
        self.rows[1]["jobs"][0].update(error="exit", exit=37)
        result = c.summarize(self.meta, self.rows)["cases"]["mixed"]
        self.assertNotIn("candidate_minus_baseline", result)
        self.assertFalse(result["by_arm"]["candidate"]["eligible"])

    def test_rejects_posthoc_trace_edits_and_bad_samples(self):
        for mutation in (
            lambda rows: rows.pop(), lambda rows: rows.append(rows[0]),
            lambda rows: rows[-1]["probe_ms"].pop(),
            lambda rows: rows[-1]["pool"].update(initial_host_idle=0),
            lambda rows: rows[-1]["pool"].update(cpus=20),
            lambda rows: rows[-1]["jobs"][0].update(run=2),
            lambda rows: rows[-1]["jobs"][0].update(exit=9),
            lambda rows: rows[-1]["jobs"][0].update(wait_ms=float("nan")),
        ):
            rows = copy.deepcopy(self.rows)
            mutation(rows)
            with self.assertRaises(ValueError):
                c.summarize(self.meta, rows)
        self.meta["cases"]["mixed"]["jobs"][0]["units"] -= 1
        with self.assertRaises(ValueError):
            c.summarize(self.meta, self.rows)

    def test_forbids_replacing_the_command_with_a_flag(self):
        for value in ("--direct", "--direct=true", "--", "--foo=secret path", "--flag=$PATH"):
            with self.assertRaises(argparse.ArgumentTypeError):
                c.flag(value)


if __name__ == "__main__":
    unittest.main()
