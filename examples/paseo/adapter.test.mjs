import assert from "node:assert/strict";
import test from "node:test";
import { plan } from "agentkernel-scheduler/coordination";
import { previewReport, queueStart } from "./adapter.mjs";
import { fixture } from "./fixture.mjs";

const reviewer = { agent: { id: "reviewer" } };

test("send returns void and only the named attempt receives each report", async () => {
  const { starts, state, context } = fixture();
  const sent = [];
  const paseo = { agents: { ref: id => ({
    async send(text, options) { sent.push({ id, envelope: JSON.parse(text), options }); },
  }) } };
  for (const action of starts) {
    const messageId = "paseo-" + action.intent.task;
    assert.equal(await queueStart(paseo, action, { text: "Review", messageId }), undefined);
    assert.equal(sent.at(-1).id, "reviewer");
    assert.deepEqual(sent.at(-1).options, { activeTurnBehavior: "queue", messageId });
  }
  assert.equal(sent.length, 2);
  assert.ok(state.attempts.every(a => a.phase === "dispatching"));
  const report = i => ({
    attempt: sent[i].envelope.attempt, outcome: "succeeded", result: "artifact/" + i,
  });
  assert.throws(() => previewReport(state, context, { agent: { id: "lead" } }, report(1), "spoof"));
  assert.throws(() => previewReport(state, context, reviewer, { ...report(1), attempt: "old" }, "late"));
  const second = previewReport(state, context, reviewer, report(1), "r2").next;
  assert.equal(second.tasks.find(t => t.id === "a").status, "active");
  assert.equal(second.tasks.find(t => t.id === "b").result, "artifact/1");
  const both = previewReport(second, context, reviewer, report(0), "r1").next;
  assert.equal(both.tasks.find(t => t.id === "a").result, "artifact/0");
  assert.equal(both.attempts.filter(a => a.grant).length, 2);
});

test("no dispatch before claim and no second send on lost response", async () => {
  const { starts: [action], state, context } = fixture();
  let calls = 0;
  const paseo = { agents: { ref: () => ({
    async send() { calls++; throw new Error("connection lost"); },
  }) } };
  const msg = { text: "Review", messageId: "paseo-a" };
  await assert.rejects(queueStart(paseo, { ...action, state: "ready" }, msg));
  const fact = await queueStart(paseo, action, msg);
  assert.deepEqual(fact, { kind: "receipt", action: action.id, evidence: "unknown" });
  const decision = plan(state, {
    schema: 1, id: "lost", scope: state.scope, actor: "@host", fact,
  }, context);
  assert.equal(decision.next.tasks.find(t => t.id === "a").status, "uncertain");
  assert.equal(decision.actions.length, 0);
  assert.equal(calls, 1);
});
