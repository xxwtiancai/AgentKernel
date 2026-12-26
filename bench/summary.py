"""Render paired comparisons as a Markdown summary for the operator and CI."""

import argparse
import json
from pathlib import Path


def delta(metrics, key):
    for unit, suffix in (("pct", "%"), ("ms", " ms")):
        value = metrics.get(f"{key}_delta_{unit}")
        if value is None:
            continue
        estimate = f"{value['estimate']:+.3f}{suffix}"
        if "ci95" in value:
            lo, hi = value["ci95"]
            return f"{estimate} [{lo:+.3f}, {hi:+.3f}]"
        return estimate
    return "—"


def render(reports):
    yield "## Paired measurements"
    yield ""
    yield ("Each row compares the candidate with a complete control. Higher throughput "
           "and lower latency are better. Brackets show 95% paired bootstrap intervals. "
           "A dash means no valid comparison for that metric.")
    yield ""
    yield "| Case | Control | Complete blocks (candidate / control) | Throughput | Full P95 | Payload P95 | Small return P95 |"
    yield "| --- | --- | --- | --- | --- | --- | --- |"
    for report in reports:
        for case, result in report.get("cases", {"native": report}).items():
            arms = result["by_arm"]
            total = report["blocks"]
            finished = arms["candidate"]["complete_blocks"]
            for control, stats in arms.items():
                if control == "candidate":
                    continue
                counts = f"{finished} of {total} / {stats['complete_blocks']} of {total}"
                metrics = result.get("candidate_minus_baseline", {}).get(control, {})
                changes = [delta(metrics, key) for key in (
                    "units_min", "full_p95", "busy_p95", "small_response_p95")]
                yield "| " + " | ".join([case, control, counts, *changes]) + " |"
    yield ""
    yield ("Inspect the raw data and guardrails before drawing conclusions. "
           "Lock contention can cause uncoordinated controls to fail. "
           "Timing on a shared runner is diagnostic.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("report", nargs="+", type=Path)
    args = p.parse_args()
    print("\n".join(render(json.loads(path.read_text(encoding="utf-8")) for path in args.report)))
