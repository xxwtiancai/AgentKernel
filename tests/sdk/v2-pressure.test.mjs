import assert from "node:assert/strict";
import test from "node:test";
import { checkPressure, createPressure, updatePressure } from "agentkernel-scheduler/v2";

const account = "org-a/key-7";
function apply(state, nowMs, event) {
  return updatePressure(state, { account, sequence: state.sequence + 1, nowMs, ...event });
}
function inspect(state, nowMs, facts = {}) {
  return checkPressure(state, { account, nowMs, recent: 0, ...facts });
}
const limit = (recent, untilMs) => ({ kind: "limited", recent, untilMs });
const success = launchedAtMs => ({ kind: "success", launchedAtMs, acceptedAtMs: launchedAtMs + 50 });

test("TC02 concurrent pressure reports extend the block and cut the window once per 30 seconds", () => {
  const initial = createPressure(account);
  const reduced = apply(initial, 100, limit(9, 1_500));
  assert.equal(inspect(initial, 100).allowed, true);
  const extended = apply(reduced, 200, limit(1, 41_000));
  const next = apply(extended, 30_099, limit(1, 31_000));
  assert.equal(next.pressure.limit, 7);
  assert.deepEqual(inspect(next, 40_999), { allowed: false, reason: "cooldown", retryAtMs: 41_000 });
  const tighter = apply(next, 30_100, limit(7, 35_000));
  assert.equal(tighter.pressure.limit, 5);
  assert.equal(inspect(tighter, 41_000, { recent: 5 }).reason, "concurrency");
  assert.deepEqual(inspect(tighter, 41_000, { recent: 4 }), { allowed: true });
});

test("M08.3 delayed receipts from an earlier window cannot relax the current restriction", () => {
  const reduced = apply(createPressure(account), 100, limit(8, 500));
  const blocked = apply(reduced, 31_000, limit(5, 36_000));
  const late = apply(JSON.parse(JSON.stringify(blocked)), 37_000, success(600));
  assert.equal(inspect(late, 37_000, { recent: 3 }).reason, "concurrency");
  assert.throws(() => apply(late, 38_000, success(37_000)), RangeError);
  const receipt = { kind: "success", account, sequence: 4, nowMs: 68_000, launchedAtMs: 37_000, acceptedAtMs: 38_000 };
  const reopened = updatePressure(late, receipt);
  assert.equal(inspect(reopened, 68_000, { recent: 3 }).allowed, true);
  assert.deepEqual(updatePressure(JSON.parse(JSON.stringify(reopened)), receipt), reopened);
  assert.throws(() => updatePressure(reopened, { ...receipt, acceptedAtMs: 37_001 }), RangeError);
  assert.throws(() => updatePressure(reopened, { ...receipt, sequence: 6 }), RangeError);
  assert.equal(inspect(reopened, 68_000, { recent: 4 }).allowed, false);
});

test("TC02 an equal millisecond needs the original launch sequence after the pressure report", () => {
  const initial = createPressure(account);
  const launch = { kind: "launch", recent: 0 };
  const receipt = { kind: "success", launchedAtMs: 100, acceptedAtMs: 100 };
  const full = { recent: 1 };
  const old = apply(initial, 100, launch);
  const blocked = apply(old, 100, limit(3, 100));
  for (const report of [receipt, { ...receipt, launchSequence: old.sequence }]) {
    assert.equal(inspect(apply(blocked, 30_100, report), 30_100, full).allowed, false);
  }

  const current = apply(blocked, 100, launch);
  const resumed = JSON.parse(JSON.stringify(current));
  const stale = apply(resumed, 30_100, { ...receipt, launchSequence: old.sequence });
  assert.equal(inspect(stale, 30_100, full).allowed, false);
  assert.equal(inspect(apply(resumed, 30_100, receipt), 30_100, full).allowed, false);
  const verified = { ...receipt, launchSequence: current.sequence };
  const expanded = apply(stale, 30_100, verified);
  assert.equal(inspect(expanded, 30_100, full).allowed, true);
  assert.equal(inspect(apply(expanded, 30_100, verified), 30_100, { recent: 2 }).allowed, false);
  const relimited = apply(current, 100, limit(3, 100));
  assert.equal(inspect(apply(relimited, 30_100, verified), 30_100, full).allowed, false);
});

test("M08.4 recovery spaces outstanding grants and committed launches using the same clock", () => {
  const reduced = apply(createPressure(account), 100, { kind: "limited", recent: 5 });
  assert.equal(inspect(reduced, 100).retryAtMs, 2_100);
  assert.equal(inspect(reduced, 2_100, { grantedAtMs: 2_100 }).retryAtMs, 2_767);
  assert.throws(() => apply(reduced, 2_099, { kind: "launch", recent: 0 }), RangeError);
  assert.throws(() => apply(reduced, 2_100, { kind: "launch", recent: 3 }), RangeError);
  const started = apply(reduced, 2_100, { kind: "launch", recent: 2 });
  assert.equal(inspect(started, 2_766).retryAtMs, 2_767);
  assert.equal(inspect(started, 2_767).allowed, true);
  assert.equal(inspect(reduced, 2_100).allowed, true);
});

test("TC02 a model-specific quota does not close other models or reopen an account quota", () => {
  const state = createPressure(account);
  const model = "Claude-Sonnet-4";
  const weekly = { account, id: "seven_day_sonnet", untilMs: 100 };
  const explicit = { account, id: "weekly", modelIds: [model], untilMs: 200 };
  const windows = [weekly, explicit];
  assert.deepEqual(inspect(state, 50, { model, windows }), { allowed: false, reason: "quota", retryAtMs: 200 });
  assert.equal(inspect(state, 50, { model: "Opus", windows }).allowed, true);
  assert.equal(inspect(state, 50, { model: "Sonnet", windows }).retryAtMs, 100);
  assert.equal(inspect(state, 200, { model, windows }).allowed, true);
  assert.equal(inspect(state, 200, { windows: [{ ...explicit, modelIds: ["Opus"], untilMs: null }], model }).allowed, true);
  assert.deepEqual(inspect(state, 50, { model, windows: [...windows, { account, id: "primary", untilMs: null }] }),
    { allowed: false, reason: "quota" });
  assert.throws(() => apply(state, 50, { kind: "launch", recent: 0, model, windows }), RangeError);
});

test("M08.4 account changes, bad clocks and invalid observations cannot authorize launches", () => {
  const other = createPressure("org-b/key-7");
  const paused = apply(createPressure(account), 100, limit(12, 500));
  assert.equal(inspect(paused, 200, { account: other.account }).reason, "account");
  assert.equal(inspect(other, 200, { account: other.account }).allowed, true);
  assert.equal(inspect(paused, 99).reason, "clock");
  assert.throws(() => apply(paused, 99, { kind: "probe" }), RangeError);
  assert.throws(() => apply(paused, 200, { kind: "quota-opened", account: other.account }), RangeError);
  assert.throws(() => apply(paused, 200, { kind: "other" }), TypeError);
  assert.throws(() => apply(paused, 200, limit(5, 150)), RangeError);
  assert.throws(() => apply(paused, Number.MAX_SAFE_INTEGER, { kind: "limited", recent: 1 }), RangeError);
  assert.throws(() => inspect(paused, 200, { grantedAtMs: 201 }), RangeError);
  assert.throws(() => inspect(paused, 200, { windows: [{ account: other.account, id: "primary", untilMs: null }] }), RangeError);
  for (const bad of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => inspect(paused, 200, { recent: bad }), RangeError);
  }
  const corrupt = { ...paused, pressure: { ...paused.pressure, limit: 0 } };
  assert.throws(() => inspect(corrupt, 200), RangeError);
});

test("TC02 probing opens on quota evidence while recovery only opens after enough observed successes", () => {
  const initial = createPressure(account);
  const probe = apply(initial, 1, { kind: "probe" });
  assert.equal(inspect(probe, 1, { recent: 1 }).allowed, false);
  assert.equal(inspect(apply(probe, 2, { kind: "quota-opened" }), 2, { recent: 1 }).allowed, true);
  const capped = apply(initial, 1, limit(200, 100));
  assert.equal(capped.pressure.limit, 23);
  const opened = apply(capped, 150, { kind: "quota-opened" });
  assert.equal(inspect(opened, 200, { recent: 23 }).allowed, false);
  const launched = apply(opened, 150, { kind: "launch", recent: 0 });
  const healthy = apply(launched, 30_200, { ...success(150), launchSequence: launched.sequence });
  assert.equal(inspect(healthy, 30_200, { recent: 23 }).allowed, true);
});
