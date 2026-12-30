import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function check(record, shadow) {
  assert.equal(record.task, "completed");
  assert.equal(record.delivery, "claimed");
  assert.equal(record.input, "completed");
  assert.equal(record.offer, true);
  assert.equal(record.reserved, true);
  assert.equal(record.plans, 1);
  assert.equal(record.allocations, 1);
  assert.equal(record.offers, 1);
  assert.deepEqual(record.received, ["message_text"]);
  assert.deepEqual(record.dispatched, ["queue_after_active"]);
  assert.deepEqual(record.committed, ["queued"]);
  assert.equal(record.sameBinding, true);
  assert.equal(record.settled, true);
  assert.equal(record.advice, shadow ? "ready" : undefined);
  for (const key of ["changes", "messages", "runs", "outbox", "attempts"]) {
    assert.ok(Number.isSafeInteger(record.before[key]) && record.before[key] >= 0);
    assert.ok(Number.isSafeInteger(record.after[key]) && record.after[key] >= 0);
  }
  assert.equal(record.after.messages, record.before.messages + 1);
  assert.equal(record.after.runs, record.before.runs + 1);
  assert.equal(record.after.attempts, record.before.attempts);
  assert.ok(record.after.changes > record.before.changes);
}

function paired(native, shadow) {
  check(native, false);
  check(shadow, true);
  const { advice, ...rest } = shadow;
  assert.deepEqual(rest, native);
}

const [left, right] = process.argv.slice(2);
if (!left) {
  const native = {
    task: "completed", delivery: "claimed", input: "completed", offer: true, reserved: true,
    plans: 1, allocations: 1, offers: 1, received: ["message_text"], dispatched: ["queue_after_active"],
    committed: ["queued"], sameBinding: true, settled: true,
    before: { changes: 5, messages: 1, runs: 1, outbox: 1, attempts: 0 },
    after: { changes: 9, messages: 2, runs: 2, outbox: 1, attempts: 0 },
  };
  const valid = { ...native, advice: "ready" };
  paired(native, valid);
  const faults = [
    { offers: 0 }, { offers: 2 }, { allocations: 2 }, { plans: 0 }, { reserved: false },
    { received: [] }, { received: ["message_text", "message_text"] }, { dispatched: [] },
    { dispatched: ["queue_after_active", "queue_after_active"] }, { dispatched: ["steer_active"] },
    { committed: [] }, { committed: ["starting"] }, { committed: ["queued", "queued"] },
    { sameBinding: false }, { settled: false }, { advice: "wait" },
    ...Object.keys(native.after).map(k => ({ after: { ...native.after, [k]: native.after[k] + 1 } })),
  ];
  for (const fault of faults) {
    assert.throws(() => paired(native, { ...valid, ...fault }), assert.AssertionError);
  }
  console.log(JSON.stringify({ valid: true, rejected: faults.length }));
} else {
  const native = JSON.parse(readFileSync(left, "utf8"));
  console.log(JSON.stringify(native));
  if (right) paired(native, JSON.parse(readFileSync(right, "utf8")));
  else check(native, false);
  console.log(JSON.stringify({ path: "TC07", receiver: "ProviderContinuationService",
    parentMailbox: native.committed, matchedShadow: !!right }));
}
