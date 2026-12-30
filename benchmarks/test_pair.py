"""Unit checks for the optional real-tool comparison."""

import argparse
import copy
import json
import tempfile
import unittest
from pathlib import Path

from tools import pair


class RealPairTests(unittest.TestCase):
    def test_optimized_controls_change_settings_only(self):
        args = argparse.Namespace(cpus=2, max_live=2, sample_ms=100, candidate_sample_ms=200,
                                  alternate_sample_ms=100, candidate_host_idle="true",
                                  candidate_serve_flag=["--ak-nice=0"], alternate_serve_flag=["--ak-nice=8"],
                                  alternate_ak=None, candidate_flag=[], alternate_flag=[], pool_binary="test",
                                  interactive=False, candidate_group_by="session")
        trial = pair.profile_for("candidate", args)
        alt = pair.profile_for("alternate", args)
        default = pair.profile_for("ak_default", args)
        self.assertEqual([p["sample_ms"] for p in (trial, alt, default)], [200, 100, 100])
        self.assertIn("--ak-nice=8", alt["serve_flags"])
        self.assertFalse(any(f.startswith("--ak-") for f in default["serve_flags"]))
        self.assertEqual(args.candidate_serve_flag, ["--ak-nice=0"])
        for p in (trial, alt, default):
            self.assertEqual((p["server"], p["client"], p["interactive"]), ("pool", "ak_session", False))

    def test_discovery_does_not_visit_the_changing_cargo_tree(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            pair.prepare(home)
            self.assertEqual([p.name for p in (home / "playwright").iterdir()], [pair.FIXTURE.name])
            self.assertTrue((home / "cargo" / "Cargo.toml").is_file())
            self.assertFalse((home / "playwright" / "target").exists())

    def test_error_category_never_copies_diagnostics_into_the_report(self):
        self.assertEqual(pair.failure_kind(b"ENOENT: scandir '/private/path'", b""), "missing_file")
        self.assertEqual(pair.failure_kind(b"unknown", b"a private message"), "unclassified")

    def test_identical_native_caps_and_payloads(self):
        tools = {k: "/path with space/" + k for k in ("cargo", "playwright", "ak", "ripsaw")}
        for tool, cap in (("cargo", "-j2"), ("playwright", "--workers=2")):
            direct = pair.command("direct", tool, tools)
            self.assertIn(cap, direct)
            for arm in pair.ARM_NAMES:
                if arm == "direct":
                    continue
                invocation = pair.command(arm, tool, tools)
                self.assertEqual(direct, invocation[invocation.index("--") + 1:])
                self.assertEqual(invocation[0], tools["ak"] if arm in pair.AK_ARMS else tools["ripsaw"])

    def test_requires_new_artifacts_with_same_run_id(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            pair.prepare(home)
            self.assertEqual(len(list((home / "cargo").glob("batch*/src/lib.rs"))), pair.CRATES)
            build = home / "cargo" / "target"
            build.mkdir()
            events = []
            for i in range(pair.CRATES):
                dep = build / f"batch{i}.d"
                dep.write_text("# env-dep:RIPSAW_RUN=2\n")
                artifact = build / f"libbatch{i}.rmeta"
                artifact.write_bytes(b"metadata")
                events.append({"reason": "compiler-artifact", "target": {"name": f"batch{i}"},
                               "filenames": [str(artifact)], "fresh": False})
            events.append({"reason": "build-finished", "success": True})

            def observe():
                return pair.cargo_run(home, "\n".join(map(json.dumps, events)))

            self.assertEqual(observe(), 2)
            events[0]["fresh"] = True
            with self.assertRaises(ValueError):
                observe()
            events[0]["fresh"] = False
            dep.write_text("# env-dep:RIPSAW_RUN=1\n")
            with self.assertRaises(ValueError):
                observe()

    def test_browser_requires_all_results_and_both_workers(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            (home / "samples").mkdir()
            for i in range(pair.TESTS):
                (home / "samples" / f"{i}.json").write_text(
                    json.dumps({"run": 1, "worker": i % 2, "workers": 2}))
            stats = {"expected": pair.TESTS, "unexpected": 0, "flaky": 0, "skipped": 0}
            self.assertEqual(pair.playwright_run(home, json.dumps({"stats": stats})), 1)
            for key in ("flaky", "skipped", "unexpected"):
                with self.assertRaises(ValueError):
                    pair.playwright_run(home, json.dumps({"stats": {**stats, key: 1}}))
            (home / "samples/0.json").write_text('{"run":2,"worker":1,"workers":2}')
            with self.assertRaises(ValueError):
                pair.playwright_run(home, json.dumps({"stats": stats}))

    def test_observe_serialization_without_excluding_it(self):
        receipts = [
            {"id": 1, "submitted": "2026-12-27T00:00:00Z", "started": "2026-12-27T00:00:00Z",
             "ended": "2026-12-27T00:00:01.0001Z", "outcome": "succeeded", "exit_code": 0},
            {"id": 2, "submitted": "2026-12-27T00:00:00Z", "started": "2026-12-27T00:00:02Z",
             "ended": "2026-12-27T00:00:03Z", "outcome": "succeeded", "exit_code": 0},
        ]
        jobs = [{"run": 1}, {"run": 2}]
        self.assertEqual(pair.receipts(jobs, receipts), 0)
        self.assertEqual(jobs[1]["queue_ms"], 2000)
        with self.assertRaises(ValueError):
            pair.receipts(jobs, receipts[:1] * 2)

    def test_missing_or_failed_work_never_wins(self):
        meta = {"schema": "tools-pair-v1", "blocks": 2, "profiles": {"direct": {}, "candidate": {}},
                "work": pair.workload(), "seed": 7}
        rows = []
        for block in range(2):
            for arm in meta["profiles"]:
                row = {"block": block, "arm": arm, "probe_ms": [0.6] * 100,
                       "jobs": [{"tool": name, "completed": count, "dispatch_ms": 1,
                                 "exited_ms": 500, "error": None, "exit": 0, "run": 0}
                                for name, count in (("cargo", pair.CRATES), ("playwright", pair.TESTS))]}
                if arm == "candidate":
                    row.update(pool={"version": "akpool-v1", "starts": 2, "inline": 2}, overlap_ms=250)
                    for i, job in enumerate(row["jobs"]):
                        job.update(run=i + 1, start_ms=25, queue_ms=20, end_ms=275)
                rows.append(row)
        result = pair.summarize(meta, rows)
        self.assertEqual(result, pair.summarize(meta, reversed(rows)))
        self.assertEqual(result["by_arm"]["candidate"]["overlapping_blocks"], 2)
        self.assertEqual(result["candidate_minus_baseline"]["direct"]["units_min_delta_pct"]["estimate"], 0)
        for invalid in (rows[1:], rows + rows, [*rows[:-1], dict(rows[-1], overlap_ms=2)]):
            with self.assertRaises(ValueError):
                pair.summarize(meta, invalid)
        wrong_count = copy.deepcopy(rows)
        wrong_count[0]["jobs"][0]["completed"] -= 1
        with self.assertRaises(ValueError):
            pair.summarize(meta, wrong_count)
        wrong_route = copy.deepcopy(rows)
        wrong_route[1]["pool"]["inline"] = 1
        with self.assertRaises(ValueError):
            pair.summarize(meta, wrong_route)
        rows[1]["jobs"][0].update(error="exit", exit=1, exited_ms=1)
        failure = pair.summarize(meta, rows)
        self.assertNotIn("candidate_minus_baseline", failure)
        self.assertEqual(failure["by_arm"]["candidate"], {"complete_blocks": 1, "failed_blocks": 1})


if __name__ == "__main__":
    unittest.main()
