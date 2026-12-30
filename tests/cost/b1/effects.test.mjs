import assert from "node:assert/strict";
import test from "node:test";
import { normalize } from "./effects.mjs";

function calls(prefix) {
  const start = task => ({ id: prefix + task, kind: "start", task, target: "W",
    attempt: prefix + "attempt" + task, grant: prefix + "grant" + task,
    input: JSON.stringify({ text: "review", artifact: task }), messageIds: [], messages: [] });
  const review = start("T1");
  const other = start("T2");
  const send = (id, mail) => ({ id: prefix + id, kind: "deliver", target: mail.to,
    route: "queue", message: mail.id, mail });
  const question = { id: "q", kind: "question", task: review.task, attempt: review.attempt,
    from: "W", to: "A", delivery: "pending", body: "OK?", followOwner: true };
  const answer = { id: "ack", replyTo: "q", kind: "answer", from: "B", to: "W", task: review.task,
    attempt: review.attempt, delivery: "pending", body: JSON.stringify({ artifact: "T1", text: "yes" }) };
  const result = { kind: "result", task: other.task, attempt: other.attempt, from: "W", to: "A",
    id: prefix + "result", body: "fine", delivery: "pending" };
  return [review, send("ask", question), other, send("done", result), send("moved", { ...question, to: "B" }),
    { ...review, id: prefix + "resume", kind: "resume", grant: prefix + "new", messageIds: ["ack"], messages: [answer] }];
}

test("B1 compares the same handoff across independent stores with different opaque keys", () => {
  const trace = calls("left");
  const saved = structuredClone(trace);
  assert.deepEqual(normalize(trace), normalize(calls("right")));
  assert.deepEqual(trace, saved);
});

test("B1 never treats swapped results or equal counts as equivalent effects", () => {
  const expected = normalize(calls("left"));
  for (const mutate of [
    rows => { rows[3].target = rows[3].mail.to = "B"; },
    rows => { rows[3].mail.body = "other"; },
    rows => { rows[2].input = rows[0].input; },
    rows => { [rows[2], rows[1]] = [rows[1], rows[2]]; },
  ]) {
    const changed = calls("right");
    mutate(changed);
    assert.notDeepEqual(normalize(changed), expected);
  }
});

test("B1 rejects broken launch, reply, version and recipient links before comparing arms", () => {
  for (const mutate of [
    rows => { rows[2].id = rows[0].id; },
    rows => { rows[2].attempt = rows[0].attempt; },
    rows => { rows[5].attempt = rows[2].attempt; },
    rows => { rows[5].grant = rows[0].grant; },
    rows => { rows[5].messages[0].replyTo = "other"; },
    rows => { rows[5].messages[0].from = "A"; },
    rows => { rows[5].messages[0].body = '{"artifact":"T2"}'; },
    rows => { rows[5].messages[0].attempt = rows[2].attempt; },
    rows => { rows[5].messageIds = []; },
    rows => { rows[3].mail.attempt = rows[0].attempt; },
    rows => { rows[3].mail.from = "unknown"; },
    rows => { rows[3].message = "other"; },
    rows => { rows[3].target = "H"; },
    rows => { rows[3].kind = "unknown"; },
  ]) {
    const changed = calls("bad");
    mutate(changed);
    assert.throws(() => normalize(changed), assert.AssertionError);
  }
  assert.throws(() => normalize([]), assert.AssertionError);
});

test("B1 normalizes a generated notification ID and preserves its original result", () => {
  function wake(prefix) {
    const [, , start, { mail }] = calls(prefix);
    return [start, { id: prefix + "wake", kind: "start", target: "A", task: prefix + "notice",
      attempt: prefix + "running", grant: prefix + "permit", input: mail.body, messageIds: [mail.id], messages: [mail] }];
  }
  assert.deepEqual(normalize(wake("one")), normalize(wake("two")));
  const wrong = wake("three");
  wrong[1].messages[0].to = "H";
  assert.throws(() => normalize(wrong), assert.AssertionError);
});

test("B1 binds cancellation to the active attempt after a retry", () => {
  const a = calls("first")[0];
  const b = calls("retry")[0];
  const cancel = { id: "cancel", kind: "cancel", target: "W", attempt: b.attempt };
  const actual = normalize([a, b, cancel]);
  assert.equal(actual[2].attempt, actual[1].attempt);
  assert.notEqual(actual[1].attempt, actual[0].attempt);
  assert.throws(() => normalize([a, b, { ...cancel, attempt: a.attempt }]), assert.AssertionError);
});
