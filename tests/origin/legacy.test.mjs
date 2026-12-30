import assert from "node:assert/strict";
import test from "node:test";
import { host } from "./legacy.mjs";

const submit = (task, after = []) => ({ kind: "submit", task, lane: task, to: task, input: task, after });
const question = { kind: "question", id: "Q", to: "lead", body: "Proceed?" };

test("v1 cannot bind a gate to a task before its first attempt", () => {
  const h = host();
  h.apply("lead", submit("code"));
  h.apply("lead", submit("tests"));
  h.apply("lead", submit("review", ["code", "tests"]));
  const decision = h.apply("review", {
    kind: "post", mail: { ...question, from: "review", task: "review", attempt: "future" },
  });
  assert.deepEqual(decision.reasons, [{ subject: "review", code: "stale" }]);
  assert.deepEqual(decision.next.mail, []);
  for (const task of ["code", "tests"]) {
    h.start(task);
    h.complete(task);
  }
  assert.equal(h.start("review").kind, "start");
});

test("v1 can dispatch unrelated work on a repeated answer with new eligibility", () => {
  const h = host();
  h.apply("lead", submit("review"));
  const { attempt, grant } = h.start("review");
  h.apply("review", { kind: "park", attempt, grant, open: [question], waitFor: [{ kind: "question", id: "Q" }] });
  h.apply("lead", submit("code"));
  const answer = id => ({
    kind: "post", mail: { kind: "answer", id, replyTo: "Q", from: "lead", to: "review", task: "review",
      attempt, body: "yes" },
  });
  const first = h.apply("lead", answer("first"));
  assert.deepEqual(first.actions, []);
  const replay = h.apply("lead", answer("again"), ["code"]);
  assert.deepEqual(replay.next.mail, first.next.mail);
  assert.deepEqual(replay.actions.map(a => [a.intent.kind, a.intent.task]), [["start", "code"]]);
});
