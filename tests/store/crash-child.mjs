import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openStore } from "agentkernel-scheduler/sqlite";

export function fixture(store, scope, { lookup, dedup }) {
  const caps = { routes: ["queue"], lookup, dedup, cancel: true };
  const targets = Object.fromEntries(["owner", "worker"].map(instance => [instance, { instance, state: "idle", caps }]));
  const host = "@host";
  const facts = { mode: "L2", namespace: "C04", nowMs: 10, policy: "v1", capacity: 1, generation: 1,
    principal: host, instance: host, authorized: true, targets };
  function apply(id, fact, actor = host) {
    return store.apply({ schema: 2, scope, id, actor, fact }, { ...facts, principal: actor, instance: actor });
  }
  const submit = () => apply("submit", {
    kind: "submit", task: "T", lane: "L", to: "worker", input: " patch ", after: [],
  }, "owner");
  const tick = id => apply(id, { kind: "tick" });
  const receipt = (action, evidence) => apply(evidence + action, { kind: "receipt", action, evidence });
  function complete({ attempt, grant }, result) {
    const decision = apply("complete", { kind: "report", attempt, grant, result, outcome: "succeeded" }, "worker");
    assert.equal(decision.outcome, "applied");
    assert.equal(apply("release", { kind: "release", grant }).outcome, "applied");
    return decision.actions[0];
  }
  function claim(id) {
    const action = store.claim(id, facts);
    assert.equal(action?.state, "inflight");
    const { tasks, mail } = store.read().graph;
    const { intent } = action;
    const body = intent.kind === "start" ? tasks.find(t => t.id === intent.task).input
      : mail.find(m => m.id === intent.message).body;
    return { id, intent, body };
  }
  return { facts, apply, tick, submit, claim, complete, receipt };
}

if (import.meta.main) {
  const [, , path, scope, boundary, capabilities] = process.argv;
  const db = new DatabaseSync(path);
  const store = openStore(db, scope);
  const f = fixture(store, scope, JSON.parse(capabilities));

  async function exchange(message) {
    const response = once(process, "message");
    process.send(message);
    const [answer] = await response;
    assert.equal(answer.id, message.id ?? message.effect.id);
    return answer;
  }

  const stop = (point, id) => point === boundary && exchange({ point, id });
  db.exec("BEGIN IMMEDIATE");
  assert.equal(f.submit().outcome, "applied");
  const [start] = f.tick("dispatch").actions;
  await stop("before-commit", start.id);
  db.exec("COMMIT");
  await stop("after-commit", start.id);

  const work = f.claim(start.id);
  await stop("after-claim", start.id);
  const ack = await exchange({ point: "received", effect: work });
  db.exec("BEGIN IMMEDIATE");
  assert.equal(f.receipt(ack.id, "accepted").outcome, "applied");
  const notice = f.complete(work.intent, ack.result);
  await stop("before-result-commit", ack.id);
  db.exec("COMMIT");
  await stop("after-result-commit", notice.id);

  const delivery = await exchange({ point: "notified", effect: f.claim(notice.id) });
  assert.equal(f.receipt(delivery.id, "accepted").outcome, "applied");
  store.close();
  db.close();
  process.disconnect();
}
