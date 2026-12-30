"""Synthetic controls exercise only the independent observer."""
import unittest
from copy import deepcopy

from judge import check


def example():
    partial = {"total": 350, "committed": 100, "next": ["right"], "historyNext": ["left", "right"],
               "questions": ["unit"], "invoice": None}
    final = {"total": 575, "committed": 575, "next": [], "historyNext": [],
             "questions": [], "invoice": "575 cents"}
    steps = {}
    for pid, (phase, rows) in enumerate({
        "start": [("enter-right", 100), ("enter-left", 100), ("line-left", 250),
                  ("fault", "interrupt"), ("checkpoint", "interrupt")],
        "partial": [("snapshot", partial)],
        "resume": [("enter-right", 100), ("answer", "cents"), ("line-right", 225), ("publish", 575)],
        "final": [("snapshot", final)],
    }.items(), 10):
        steps[phase] = {
            "pid": pid, "exit": -9 if phase == "start" else 0, "ms": 12,
            "invoice": "575 cents\n" if phase in ("resume", "final") else None,
            "events": [{"pid": pid, "trial": "interrupt-1", "event": k, "value": v} for k, v in rows],
        }
    return {"trial": "interrupt-1", "steps": steps}


class Observer(unittest.TestCase):
    def test_positive_and_damaged_records(self):
        observed = example()
        self.assertEqual(check(observed)["invoices"], 1)
        cases = {
            "first effect missing": lambda r: r["start"]["events"].pop(2),
            "two deliveries": lambda r: r["resume"]["events"].append(r["resume"]["events"][-1]),
            "left reruns": lambda r: r["resume"]["events"][0].update(event="enter-left"),
            "same round sees pending state": lambda r: r["resume"]["events"][0].update(value=350),
            "bad answer": lambda r: r["resume"]["events"][1].update(value="dollars"),
            "wrong branch": lambda r: r["partial"]["events"][0]["value"].update(next=["left"]),
            "history exposed uncommitted data": lambda r: r["partial"]["events"][0]["value"].update(committed=350),
            "no pending value": lambda r: r["partial"]["events"][0]["value"].update(total=100),
            "invoice before barrier": lambda r: r["start"].update(invoice="575 cents\n"),
            "wrong bytes": lambda r: r["final"].update(invoice="575 cents"),
            "unknown": lambda r: r["final"]["events"][0]["value"].update(next=["right"]),
            "refused": lambda r: r["resume"].update(exit=1),
            "unobserved interruption": lambda r: r["start"].update(exit=0),
            "missing fault record": lambda r: r["start"]["events"].pop(),
            "same worker": lambda r: r["partial"].update(pid=r["start"]["pid"]),
            "missing state probe": lambda r: r.pop("partial"),
            "different trial": lambda r: r["final"]["events"][0].update(trial="interrupt-2"),
            "missing all effects": lambda r: r["resume"].update(events=[]),
        }
        for name, change in cases.items():
            with self.subTest(name=name):
                broken = deepcopy(observed)
                change(broken["steps"])
                with self.assertRaises(AssertionError):
                    check(broken)
        print("Rejected", len(cases), "damaged observations")


if __name__ == "__main__":
    unittest.main(verbosity=2)
