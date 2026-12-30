import assert from "node:assert/strict";
import test from "node:test";
import { assessReport } from "agentkernel-scheduler/v2";

const binding = { scope: "run", operation: "work", attempt: "dispatch", instance: "receiver",
  generation: 1, grant: "turn", version: "artifact" };
const result = { status: "succeeded", value: [1, 2] };
const report = { binding, result };
const authority = { authorized: true, current: binding };

test("M19.5 an unverified caller or stale binding cannot use a prior result", () => {
  assert.equal(assessReport(report, authority), "apply");
  assert.equal(assessReport(report, { ...authority, authorized: false, prior: report }), "denied");
  assert.equal(assessReport(report, { authorized: true, current: null, prior: report }), "unknown");
  for (const field of Object.keys(binding)) {
    const stale = { ...binding, [field]: field === "generation" ? 2 : "other" };
    assert.equal(assessReport(report, { ...authority, current: stale, prior: report }), "stale");
    assert.equal(assessReport({ ...report, binding: stale }, authority), "stale");
    assert.equal(assessReport(report, { ...authority, prior: { binding: stale, result } }), "stale");
  }
});

test("M19.5 a matched report is idempotent while changed content conflicts", () => {
  const prior = structuredClone(report);
  const compare = result => assessReport({ result, binding: { ...binding } }, { ...authority, prior });
  assert.equal(compare({ value: [1, 2], status: "succeeded" }), "duplicate");
  assert.equal(compare({ value: [1, 2], status: "failed" }), "conflict");
  assert.equal(compare({ value: [2, 1], status: "succeeded" }), "conflict");
  assert.deepEqual(prior, report);
  assert.throws(() => compare(undefined));
  assert.throws(() => assessReport({ binding: { ...binding, instance: "" }, result }, authority));
  assert.throws(() => assessReport({ binding: { ...binding, generation: -1 }, result }, authority));
  assert.throws(() => assessReport({ binding: { ...binding, owner: "self" }, result }, authority));
});
