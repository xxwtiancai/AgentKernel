import assert from "node:assert/strict";
import test from "node:test";
import { decideCompletion, switchCompletion } from "./route.mjs";

function sample() {
  const completion = { parentRunId: "parent", messageId: "first", generation: 3 };
  const delivery = { generation: 3, messageId: "first", taskIds: ["a", "b"] };
  const projection = {
    thread: { id: "conversation" },
    runs: [{ id: "parent", threadId: "conversation", delegatedCompletion: { disposition: "open", delivery } }],
    messages: [],
  };
  return { completion, delivery, projection };
}

test("TC07 the installed package owns eligibility, including pending mailbox steer and stale replay", () => {
  const queues = {};
  switchCompletion(queues, "conversation", 0, "managed");
  const plan = ({ completion, projection }, pending = false) => decideCompletion(
    queues, "conversation", projection, completion, () => assert.fail("Competing planner"), () => pending,
  );
  const live = sample();
  const before = structuredClone(live);
  assert.equal(plan(live).delivery, live.delivery);
  assert.deepEqual(live, before);
  live.projection.messages.push({ id: "first" });
  assert.equal(plan(live).delivery, undefined);
  assert.equal(plan(live, true).delivery, live.delivery);
  for (const change of [
    t => t.completion.generation++,
    t => { t.completion.messageId = "unreserved"; },
    t => { t.completion.parentRunId = "other"; },
    t => { t.projection.thread.id = "another"; },
    t => { t.projection.runs[0].threadId = "another"; },
    t => { t.projection.runs[0].delegatedCompletion.disposition = "closed"; },
    t => { t.projection.runs[0].delegatedCompletion.delivery = null; },
  ]) {
    const item = sample();
    change(item);
    assert.equal(plan(item).delivery, undefined);
  }
});

test("F12 a shadow discrepancy cannot allocate, take over, or cross a thread or runtime", () => {
  const queues = {};
  switchCompletion(queues, "conversation", 0, "shadow");
  const { projection, completion } = sample();
  let native = 0;
  const plan = (scope, id) => decideCompletion(scope, id, projection, completion,
    () => { native++; return undefined; }, () => false);
  const shadow = plan(queues, "conversation");
  assert.equal(shadow.agrees, false);
  assert.equal(shadow.delivery, undefined);
  assert.equal(plan({}, "conversation").mode, "native");
  assert.equal(plan(queues, "another").mode, "native");
  assert.equal(native, 3);
  assert.equal(shadow.current(), true);
});

test("F13 a ticket from a previous owner cannot become current after ABA, including a failed switch", () => {
  const queues = {};
  const { projection, completion } = sample();
  const start = () => decideCompletion(queues, "conversation", projection, completion,
    () => undefined, () => false);
  const original = start();
  assert.equal(switchCompletion(queues, "conversation", 0, "managed"), 1);
  const selected = start();
  assert.ok(selected.delivery);
  assert.equal(original.current(), false);
  assert.throws(() => switchCompletion(queues, "conversation", 0, "native"), { code: "stale" });
  assert.throws(() => switchCompletion(queues, "conversation", 1, "typo"), TypeError);
  assert.equal(selected.current(), true);
  assert.equal(switchCompletion(queues, "conversation", 1, "native"), 2);
  assert.equal(start().delivery, undefined);
  assert.equal(selected.current(), false);
  assert.equal(switchCompletion(queues, "conversation", 2, "managed"), 3);
  assert.equal(selected.current(), false);
  assert.equal(start().current(), true);
});
