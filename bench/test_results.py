"""Check that every archived local run remains inspectable and complete."""

import gzip
import json
import unittest
from collections import Counter
from pathlib import Path

import compare
import evidence

RESULTS = Path(__file__).with_name("results")


class RecordedEvidence(unittest.TestCase):
    def test_archive_inventory_and_checksums(self):
        manifest = json.loads(evidence.INDEX.read_text(encoding="utf-8"))
        actual = {p.relative_to(RESULTS.resolve()).as_posix(): evidence.digest(p.read_bytes())
                  for p in evidence.inventory(RESULTS.resolve())}
        self.assertEqual(actual, {name: row["sha256"] for name, row in manifest.items()})

    def test_raw_trials_have_one_row_per_block_case_and_arm(self):
        traces = list(RESULTS.glob("*.jsonl.gz"))
        self.assertTrue(traces)
        for trace in traces:
            with self.subTest(trace=trace.name), gzip.open(trace, "rt", encoding="utf-8") as f:
                meta = json.loads(next(f))
                live_probes = meta["schema"] == "compare-v1"
                arms = meta["profiles"] if live_probes else meta["arms"]
                expected = {(b, c, a) for b in range(meta["blocks"])
                            for c in meta["cases"] for a in arms}
                seen = Counter()
                for line in f:
                    self.assertNotIn("/Users/", line)
                    self.assertNotIn("/home/", line)
                    self.assertNotIn('"argv"', line)
                    row = json.loads(line)
                    key = row["block"], row["case"], row["arm"]
                    seen[key] += 1
                    if live_probes:
                        period = meta["cases"][row["case"]]["probe_ms"]
                        compare.probe_stats(row["jobs"], row["probe_ms"], period)
                    else:
                        self.assertEqual(len(row["probe_ms"]), 100)
                    self.assertEqual(len(row["jobs"]), len(meta["cases"][row["case"]]["jobs"]))
                    for i, job in enumerate(row["jobs"]):
                        if job["error"] is None:
                            self.assertEqual(job["exit"], 0)
                            self.assertLessEqual(job["entered_ms"], job["finished_ms"])
                            self.assertLessEqual(job["finished_ms"], job["exited_ms"])
                            if "pool" in row:
                                self.assertIn("pool_queue_launch_ms", job)
                            if "suite" in meta:
                                count = meta["cases"][row["case"]]["jobs"][i]["units"]
                                self.assertEqual(job["tests_passed"], count)
                self.assertEqual(set(seen), expected)
                self.assertTrue(all(n == 1 for n in seen.values()))

    def test_original_failure_is_retained(self):
        with gzip.open(RESULTS / "pilot-darwin-arm64.jsonl.gz", "rt") as stream:
            next(stream)
            pilot = [r for r in map(json.loads, stream) if r["arm"] == "ak" and r["case"] == "locks"]
        exits = Counter(j["exit"] for row in pilot for j in row["jobs"])
        self.assertEqual(exits, {0: 119, -4: 1})

    def test_runner_overlap_is_recomputable(self):
        self.check_tools(json.loads((RESULTS / "tools-darwin-arm64.json").read_text()))
        runtime = json.loads((RESULTS / "runtime-v0.2.0-rc.1-darwin-arm64.json").read_text())
        self.assertEqual(runtime["optimized"]["attached_starts"], 5)
        for mode in ("stock", "optimized"):
            self.check_tools(runtime[mode])
        with gzip.open(RESULTS / "balanced-mixed-darwin-arm64.jsonl.gz", "rt") as raw:
            measured = json.loads(next(raw))["sha256"]
        for name in ("ak", "ripsaw", "pool"):
            self.assertEqual(runtime["sha256"][name], measured[name])

    def check_tools(self, data):
        self.assertGreater(data["mixed"]["overlap_ms"], 0)
        self.assertEqual(len(data["checks"]), 8)
        for row in data["checks"]:
            with self.subTest(name=row["scenario"]):
                self.assertEqual(row["exit"], 0)
                windows = row["intervals_ms"]
                self.assertEqual(len(windows), 6)
                peak = max(sum(a <= start < b for a, b in windows) for start, _ in windows)
                self.assertEqual(row["peak_overlap"], peak)
                self.assertLessEqual(peak, int(row["scenario"].split("-")[-1]))

    def test_each_agent_held_and_waited(self):
        for run in ("agent-runners", "balanced-agents"):
            checks = json.loads((RESULTS / f"{run}-darwin-arm64.json").read_text())["checks"]
            if run == "balanced-agents":
                for check in checks:
                    self.assertEqual(check["pool"], "akpool-v1")
                    self.assertEqual(check["attached_starts"], 2)
            self.check_agents(checks)

    def check_agents(self, checks):
        for role, expected in (("holder", 0), ("waiter", 130)):
            self.assertCountEqual([c[role]["name"] for c in checks], ["pi", "qwen"])
            for check in checks:
                self.assertTrue(check["same_pool"])
                self.assertEqual(check["blocked_by"], "label limit")
                self.assertEqual(check[role]["code"], expected)
                self.assertEqual(check["remaining"], 0)

    def test_initial_tool_calibration_retains_both_early_exits(self):
        with gzip.open(RESULTS / "tools/study-initial-darwin-arm64.jsonl.gz", "rt") as stream:
            meta = json.loads(next(stream))
            failures = [(r["arm"], r["block"], j["tool"], j["exit"])
                        for r in map(json.loads, stream) for j in r["jobs"] if j["error"]]
        self.assertEqual(meta["schema"], "tools-pair-v1")
        self.assertCountEqual(failures, [("tune50", 15, "playwright", 1), ("tune200", 8, "playwright", 1)])


if __name__ == "__main__":
    unittest.main()
