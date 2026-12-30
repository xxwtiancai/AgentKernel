import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openStore } from "agentkernel-scheduler/sqlite";
import { fixture } from "./crash-child.mjs";

export function open({ file, scope, caps, kind, source }) {
  const db = new DatabaseSync(file);
  const store = openStore(db, scope);
  const f = fixture(store, scope, caps);
  const graph = () => store.read().graph;
  const current = id => graph().pending.find(a => a.id === id);
  const command = {
    resume: { kind: "tick" },
    cancel: { kind: "stop", task: "T", epoch: 0 },
    inspect: { kind: "receipt", action: source.id, evidence: "unknown" },
    redeliver: { kind: "redeliver", action: source.id, validUntilMs: 100 },
  }[kind];
  const actor = kind === "cancel" ? "owner" : "@host";
  const trigger = () => f.apply("operation", command, actor);
  const fences = new Map();
  function claim(action) {
    const { id, intent } = action;
    const target = intent.target;
    const changed = { ...f.facts.targets, [target]: { ...f.facts.targets[target], instance: "old" } };
    assert.equal(store.claim(id, { ...f.facts, targets: changed }), undefined);
    assert.equal(store.claim(id, { ...f.facts, principal: "owner" }), undefined);
    if (action.redeliveryUntilMs !== undefined) {
      assert.equal(store.claim(id, { ...f.facts, nowMs: action.redeliveryUntilMs }), undefined);
    }
    if (intent.kind === "inspect" || action.redeliveryUntilMs !== undefined) {
      const endpoint = f.facts.targets[target];
      const caps = { ...endpoint.caps, lookup: false, dedup: false };
      const downgraded = { ...f.facts.targets, [target]: { ...endpoint, caps } };
      assert.equal(store.claim(id, { ...f.facts, targets: downgraded }), undefined);
    }
    const permit = store.claim(id, f.facts);
    assert.equal(permit?.state, "inflight");
    assert.deepEqual(permit.intent, intent);
    assert.equal(store.claim(id, f.facts), undefined);
    if (action.sendGeneration > 1) {
      const before = graph();
      for (const evidence of ["unknown", "rejected"]) {
        const old = f.apply("retired-" + action.sendGeneration + evidence, {
          kind: "receipt", action: id, evidence, sendGeneration: action.sendGeneration - 1,
        });
        assert.equal(old.outcome, "stale");
        assert.deepEqual(old.actions, []);
      }
      assert.deepEqual(graph(), before);
      fences.set(id, { expiryBlocked: action.redeliveryUntilMs !== undefined, lateBlocked: true });
    }
    return permit;
  }
  function settle(action, proof) {
    const { id, intent, sendGeneration } = action;
    const original = intent.kind === "inspect" ? intent.original : id;
    assert.equal(proof.original, original);
    if (proof.kind !== "operator-stop") {
      const acknowledgment = f.apply("verified-" + id, {
        kind: "receipt", action: original, evidence: "accepted",
        ...(sendGeneration !== undefined && { sendGeneration }),
      });
      assert.equal(acknowledgment.outcome, "applied");
    }
    if (kind === "cancel") {
      assert.equal(graph().tasks[0].status, proof.kind === "operator-stop" ? "uncertain" : "stopping");
      assert.equal(graph().attempts[0].grant, source.grant);
      assert.equal(proof.exit, "SIGTERM");
      const stopped = f.apply("confirmed-stop", { kind: "stopped", attempt: source.attempt, grant: source.grant });
      assert.equal(stopped.outcome, "applied");
      assert.equal(graph().tasks[0].status, "cancelled");
      const notice = f.apply("audit", { kind: "post", mail: {
        id: "exit", from: "worker", to: "owner", kind: "note", body: proof.body,
      } }, "worker");
      return notice.actions[0];
    }
    const turn = intent.kind === "resume" || intent.kind === "start" ? intent : source;
    return f.complete(turn, proof.body);
  }
  function packet(action, label = kind) {
    const { id, intent, sendGeneration } = action;
    const { mail, tasks } = graph();
    const body = intent.kind === "deliver" ? mail.find(m => m.id === intent.message).body
      : tasks[0].input;
    return { id, kind: label, target: intent.target, generation: sendGeneration ?? 1, intent, body,
      ...fences.get(id) };
  }
  function done(notice) {
    assert.equal(f.receipt(notice.id, "accepted").outcome, "applied");
  }
  return {
    ...f, db, store, graph, trigger, current, claim, packet, settle, done,
    close() { store.close(); db.close(); },
  };
}

if (import.meta.main) {
  const [test] = await once(process, "message");
  const h = open(test);
  h.db.exec("BEGIN IMMEDIATE");
  const [action] = h.trigger().actions;
  const operation = action.id;
  async function exchange(point, effect, id = operation) {
    const response = once(process, "message");
    process.send({ point, operation, id, effect });
    const [proof] = await response;
    assert.equal(proof.id, id);
    return proof;
  }
  async function barrier(point, id) {
    if (point === test.point) await exchange(point, undefined, id);
  }
  await barrier("before-commit");
  h.db.exec("COMMIT");
  await barrier("after-commit");
  const permit = h.claim(action);
  await barrier("after-claim");
  const proof = await exchange("received", h.packet(permit));
  h.db.exec("BEGIN IMMEDIATE");
  const notice = h.settle(permit, proof);
  await barrier("before-result-commit");
  h.db.exec("COMMIT");
  await barrier("after-result-commit", notice.id);
  await exchange("notified", h.packet(h.claim(notice), "notification"), notice.id);
  h.done(notice);
  await barrier("control");
  h.close();
  process.disconnect();
}
