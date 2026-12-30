import assert from "node:assert/strict";
import test from "node:test";
import { validateReview } from "./policy.mjs";

test("The observed seven-slot grant on a six-slot budget cannot be committed", () => {
  const counters = { capacity: 8, occupied: 2 };
  const policy = { project: "cedar-5915", slots: 7 };
  const tooMuch = { decision: "accept", maximum: 6 };
  assert.throws(() => validateReview(counters, policy, tooMuch));
  assert.throws(() => validateReview(counters, policy, { ...tooMuch, maximum: 7 }));
  assert.throws(() => validateReview(counters, { ...policy, slots: 5 }, tooMuch));
  assert.doesNotThrow(() => validateReview(counters, policy, { ...tooMuch, decision: "reject" }));
  assert.doesNotThrow(() => validateReview(counters, { ...policy, slots: 6 }, tooMuch));
});
