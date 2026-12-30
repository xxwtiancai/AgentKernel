import unittest

from agentkernel_scheduler.coordination_wire import canonical, decode_event, read_event


class Wire(unittest.TestCase):
    def test_ecmascript_spelling_and_boundaries(self):
        value = {"\ue000": -0.0, "🌲": [True, None, 0.25, 1.2e-6, 1e-7], "2": "two", "10": "ten"}
        self.assertEqual(canonical(value),
                         '{"10":"ten","2":"two","🌲":[true,null,0.25,0.0000012,1e-7],"\ue000":0}')
        self.assertEqual(canonical("\x00\n"), '"\\u0000\\n"')
        self.assertEqual(canonical(9007199254740991), "9007199254740991")
        cycle = []
        cycle.append(cycle)
        for bad in (cycle, 9007199254740992, 1e20, float("inf"), float("nan"), "\udc00", {1: True}, object()):
            with self.assertRaises(TypeError):
                canonical(bad)

    def test_unknown_or_incomplete_commands_fail_before_dispatch(self):
        report = {"kind": "report", "attempt": "a", "grant": "g", "result": "r", "outcome": "succeeded"}
        sample = {"schema": 2, "actor": "A", "id": "9007199254740993", "scope": "工作区🌲", "fact": report}
        decoded = decode_event(sample)
        decoded["fact"]["grant"] = "changed"
        self.assertEqual(report["grant"], "g")
        self.assertEqual(read_event(canonical(sample).encode("utf-8")), sample)
        raw = canonical(sample)
        for invalid in [raw.replace('"schema":2', '"schema":1,"schema":2'),
                        raw.replace('"grant":"g"', '"grant":"cross","grant":"g"')]:
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                read_event(invalid)
        for fact in (dict(report, grant=None), dict(report, outcome="unknown"), {"kind": "tick", "extra": 1},
                     {"kind": "admit", "task": "x", "grant": "y"}, {"kind": "future"},
                     {"kind": "retry", "epoch": True, "task": "t"},
                     {"kind": "post", "mail": {"kind": "answer", "body": "no binding"}},
                     {"kind": "dependencies", "task": "t", "epoch": 0, "version": "v",
                      "revision": 1, "add": ["a"], "remove": ["a"]}):
            with self.assertRaises(TypeError):
                decode_event(dict(sample, fact=fact))
        for old in (None, True, "2", 1, 3):
            with self.assertRaises(TypeError):
                decode_event(dict(sample, schema=old))
        for field in sample:
            with self.assertRaises(TypeError):
                decode_event({k: v for k, v in sample.items() if k != field})
        for source in ('{"schema":2,"schema":2}', '{"id":1e309}', '{"id":1e-600}',
                       '{"x":1,"x":2}', '{"x":9007199254740992}', '[]', b"\xef\xbb\xbf{}", b"\xff"):
            with self.assertRaises((ValueError, TypeError)):
                read_event(source)
