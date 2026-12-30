import assert from "node:assert/strict";
import test from "node:test";
import { cases, judge } from "./cases.mjs";

const expected = () => cases.map(({ name, expected }) => ({ name, observations: structuredClone(expected) }));

test("G4 reject a missing scenario, false denial, wrong first grant, stale release or repeated grant", () => {
  judge(expected());
  for (const change of [
    rows => rows.pop(),
    rows => rows.reverse(),
    rows => { rows[0].observations[0].started = []; },
    rows => { rows[1].observations[0].started = ["A"]; },
    rows => { rows[2].observations[0].started = ["B"]; },
    rows => { rows[3].observations[0].started = ["A", "A2"]; },
    rows => { rows[4].observations[1].started = ["B"]; },
    rows => { rows[5].observations[1].used.tree++; },
    rows => { rows[5].observations[3].used.account--; },
    rows => { rows[6].observations[0].started = ["A"]; },
    rows => { rows[7].observations[0].started = ["B"]; },
    rows => { rows.at(-1).observations[101].started = ["A52"]; },
    rows => { rows.at(-1).observations[199].started.push("B100"); },
  ]) {
    const observed = expected();
    change(observed);
    assert.throws(() => judge(observed), assert.AssertionError);
  }
});
