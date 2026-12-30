import assert from "node:assert/strict";
import test from "node:test";
import { plan } from "agentkernel-scheduler/coordination";
import { reportEvent, queueTurn } from "./adapter.mjs";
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
    assert.equal(await queueTurn(paseo, action, { text: "Review", messageId }), undefined);
    assert.equal(sent.at(-1).id, "reviewer");
    assert.deepEqual(sent.at(-1).options, { activeTurnBehavior: "queue", messageId });
  }
  assert.equal(sent.length, 2);
  assert.ok(state.attempts.every(a => a.phase === "dispatching"));
  const report = i => ({
    attempt: sent[i].envelope.attempt, grant: sent[i].envelope.grant, outcome: "succeeded", result: "artifact/" + i,
  });
  const submit = (s, actor, r) => plan(s, reportEvent(s, actor, r), context).next;
  assert.throws(() => submit(state, { agent: { id: "lead" } }, report(1)));
  assert.throws(() => submit(state, reviewer, { ...report(1), attempt: "old" }));
  assert.throws(() => submit(state, reviewer, { ...report(1), grant: "old-turn" }));
  const second = submit(state, reviewer, report(1));
  assert.equal(second.tasks.find(t => t.id === "a").status, "active");
  assert.equal(second.tasks.find(t => t.id === "b").result, "artifact/1");
  const both = submit(second, reviewer, report(0));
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
  await assert.rejects(queueTurn(paseo, { ...action, state: "ready" }, msg));
  const fact = await queueTurn(paseo, action, msg);
  assert.deepEqual(fact, { kind: "receipt", action: action.id, evidence: "unknown" });
  const decision = plan(state, {
    schema: 1, id: "lost", scope: state.scope, actor: "@host", fact,
  }, context);
  assert.equal(decision.next.tasks.find(t => t.id === "a").status, "uncertain");
  assert.equal(decision.actions.length, 0);
  assert.equal(calls, 1);
});
