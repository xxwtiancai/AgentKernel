"""Count external test outcomes. Keep upstream implementation and test bodies outside the artifact."""

import hashlib
import json
import sys
import xml.etree.ElementTree as xml
from pathlib import Path


def observe(report):
    rows = []
    for test in xml.fromstring(report).iter("testcase"):
        label = test.attrib["name"]
        assert label.strip()
        outcome = "fail" if any(test.find(tag) is not None for tag in ["failure", "error"]) else (
            "skip" if test.find("skipped") is not None else "pass"
        )
        rows.append({"title": label, "outcome": outcome})
    if not rows:
        raise ValueError("No test observations")
    return rows


if __name__ == "__main__":
    if len(sys.argv) == 1:
        controls = '<testsuite><testcase name="ok"/><testcase name="absent"><skipped/></testcase>'
        controls += '<testcase name="error"><error/></testcase><testcase name="failed"><failure/></testcase></testsuite>'
        assert [case["outcome"] for case in observe(controls)] == ["pass", "skip", "fail", "fail"]
        try:
            observe("<testsuite/>")
        except ValueError:
            pass
        else:
            raise AssertionError("Empty report accepted")
        print("Failed, skipped and empty test reports distinguished")
    else:
        file, label, code = sys.argv[1:]
        raw = Path(file).read_bytes()
        cases = observe(raw)
        print(json.dumps({"suite": label, "processExit": int(code), "junitSha256": hashlib.sha256(raw).hexdigest(),
                          "tests": cases, "matchedA0": None}))
        if int(code) or not any(case["outcome"] == "pass" for case in cases) or any(case["outcome"] == "fail" for case in cases):
            sys.exit(1)
