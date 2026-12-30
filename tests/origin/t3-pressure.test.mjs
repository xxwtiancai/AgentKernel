import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPressure, updatePressure } from "agentkernel-scheduler/v2";
import { transition } from "./t3-pressure.mjs";

test("TC02 the reference body matches the frozen T3 transition at lines 99 to 139", () => {
  const js = readFileSync(new URL("./t3-pressure.mjs", import.meta.url), "utf8");
  const declaration = `function transition(
  state: Pressure,
  now: number,
  event:
    | { type: "probe" }
    | { type: "limited"; until: number; recent: number }
    | { type: "quota-opened" }
    | { type: "launch" }
    | { type: "success"; launchedAt: number },
): Pressure {`;
  const ts = declaration + js.split("export function transition(state, now, event) {")[1].trimEnd();
  assert.equal(createHash("sha256").update(ts).digest("hex"),
    "ef6d26c7890144533419b8a0ae943ab38fbc595ba7c475f309b26681f6eaae4e");
});

test("TC02 compare account feedback with the source under the same timestamped input", () => {
  const account = "first";
  for (const recent of [0, 1, 2, 3, 4, 5, 12, 24, 25, 26, 99]) {
    for (const gap of [0, 1, 29_999, 30_000, 30_001]) {
      let state = createPressure(account);
      let source = { phase: "healthy" };
      const update = (nowMs, event, reference) => {
        state = updatePressure(state, { account, nowMs, sequence: state.sequence + 1, ...event });
        source = transition(source, nowMs, reference);
        assert.deepEqual(state.pressure, source);
      };
      update(0, { kind: "probe" }, { type: "probe" });
      update(1, { kind: "quota-opened" }, { type: "quota-opened" });
      update(2, { kind: "limited", recent, untilMs: 45_000 }, { type: "limited", recent, until: 45_000 });
      update(2 + gap, { kind: "limited", recent, untilMs: 46_000 }, { type: "limited", recent, until: 46_000 });
      update(46_000, { kind: "launch", recent: 0 }, { type: "launch" });
      update(46_001, { kind: "success", launchedAtMs: 0, acceptedAtMs: 1 }, { type: "success", launchedAt: 0 });
      update(76_010, { kind: "success", launchSequence: 5, launchedAtMs: 46_000, acceptedAtMs: 46_010 },
        { type: "success", launchedAt: 46_000 });
    }
  }
});

test("TC02 equal-time old launch is ambiguous in T3 and remains blocked with sequence evidence", () => {
  const account = "first";
  const source = transition({ phase: "healthy" }, 100, { type: "launch" });
  const reduced = transition(source, 100, { type: "limited", recent: 3, until: 100 });
  assert.equal(transition(reduced, 30_100, { type: "success", launchedAt: 100 }).limit, 2);
  const before = updatePressure(createPressure(account), { account, sequence: 1, nowMs: 100, kind: "launch", recent: 0 });
  const after = updatePressure(before, { account, sequence: 2, nowMs: 100, kind: "limited", recent: 3, untilMs: 100 });
  const result = updatePressure(after, { account, sequence: 3, nowMs: 30_100, kind: "success",
    launchedAtMs: 100, acceptedAtMs: 100, launchSequence: before.sequence });
  assert.equal(result.pressure.limit, 1);
});
