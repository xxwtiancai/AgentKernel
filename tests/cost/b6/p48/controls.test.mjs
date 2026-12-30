import assert from "node:assert/strict";
import test from "node:test";
import { scenarios } from "./inputs.mjs";
import { grade } from "./judge.mjs";

// These timelines exercise the observer alone. They never enter native results.
function controls() {
  const cases = [
    [["H1"], [], Array.from({ length: 100 }, (_, i) => ["A" + (i + 1), "B" + (i + 1)]).flat()],
    [["A1", "B1"], ["A3"], ["A2"]],
    [["A1", "B1"], ["A2", "C1"], []],
    [["A1", "B1"], ["D1"], ["A2", "C1"]],
    [["A1"], ["B1"], ["A2", "A3"]],
    [["A1"], ["B1"], ["C1"]],
    [["H1"], [], ["A1", "B1", "A2"]],
  ];
  return ["cold", "warm"].flatMap(phase => cases.map(([active, rejected, after], index) => {
    const spec = scenarios[index];
    const events = [];
    let ms = 0;
    const add = (kind, id, result) => events.push([kind, id, ms++, result]);
    for (const id of [...spec.held, ...spec.arrivals]) {
      add("offer", id);
      if (active.includes(id)) add("start", id);
      if (rejected.includes(id)) {
        ms += spec.timeoutMs ?? 0;
        add("receipt", id, spec.timeoutMs ? "timeout" : "full");
      }
    }
    if (spec.afterWait) add("offer", spec.afterWait);
    add("release", "all");
    for (const id of [...active, ...after]) {
      if (!active.includes(id)) add("start", id);
      add("end", id, id === spec.fault ? "callback" : "done");
      add("receipt", id, id === spec.fault ? "callback" : "processed:" + id);
    }
    return { phase, name: spec.name, events, elapsedMs: ms };
  }));
}

test("F18 accept complete callback records before judging the native entry", () => {
  assert.equal(grade(controls()).length, 2);
});

test("F18 reject missing, crossed, repeated, excessive and expired work", () => {
  for (const mutate of [
    rows => rows.pop(),
    rows => { rows[0].name = rows[1].name; },
    rows => { rows[0].phase = "warm"; },
    rows => { rows[1].events.pop(); },
    rows => { rows[1].events.find(e => e[0] === "start" && e[1] === "B1")[1] = "A2"; },
    rows => { rows[2].events.find(e => e[1] === "C1" && e[0] === "receipt")[3] = "processed:C1"; },
    rows => { rows[3].events.splice(6, 0, ["start", "C1", 5]); },
    rows => { rows[4].events.find(e => e[0] === "receipt" && e[1] === "B1")[3] = "timeout"; },
    rows => { rows[5].events.splice(3, 0, ["start", "B1", 2]); },
    rows => { rows[5].events[3][2] = 5; },
    rows => { rows[6].events.find(e => e[0] === "receipt" && e[1] === "A1")[3] = "processed:A1"; },
    rows => { rows[6].events.push(rows[6].events.at(-1)); },
    rows => { rows[0].elapsedMs = 5001; },
    rows => {
      const events = rows[0].events;
      const first = events.findIndex(e => e[0] === "start" && e[1] === "B1");
      // Swap two entire jobs while keeping the counts and each tenant's FIFO intact.
      const records = events.splice(first + 3, 3);
      events.splice(first, 0, ...records);
      events.forEach((e, i) => { e[2] = i; });
    },
  ]) {
    const rows = controls();
    mutate(rows);
    assert.throws(() => grade(rows), assert.AssertionError);
  }
});
