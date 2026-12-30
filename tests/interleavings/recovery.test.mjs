import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openStore } from "agentkernel-scheduler/sqlite";

const scope = "lost";
const host = "@host";
const target = { state: "idle", instance: "W", caps: {
  routes: [], cancel: false, lookup: false, dedup: false,
} };
const facts = (principal = host) => ({
  principal, instance: principal, mode: "L2", authorized: true,
  capacity: 1, generation: 1, namespace: "recovery", policy: "test", nowMs: 10,
  targets: { W: target },
});

for (const proof of ["accepted", "rejected", "unknown"]) {
  test("R10 recovery with " + proof + " execution evidence", { timeout: 60000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "c05-proof-"));
    const file = join(dir, "effects");
    writeFileSync(file, "");
    const audit = () => readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    const path = join(dir, "domain.db");
    let store = openStore(path, scope);
    const receiver = fork(new URL("./receiver.mjs", import.meta.url));
    t.after(() => {
      if (receiver.connected) receiver.disconnect();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });
    async function write(action) {
      const accepted = once(receiver, "message");
      receiver.send({ file, payload: action });
      assert.equal((await accepted)[0], action.id);
    }
    function send(id, fact, actor = host) {
      return store.apply({ schema: 2, id, scope, actor, fact }, facts(actor));
    }
    send("submit", { kind: "submit", task: "job", to: "W", lane: "one", after: [], input: "write" }, "A");
    const [action] = send("tick", { kind: "tick" }).actions;
    const claimant = fork(new URL("./process.mjs", import.meta.url));
    t.after(() => { if (claimant.connected) claimant.disconnect(); });
    const ready = once(claimant, "message");
    claimant.send({ op: "read", path, scope, id: action.id, facts: facts() });
    assert.equal((await ready)[0], store.read().graph.revision);
    const claimed = once(claimant, "message");
    claimant.send({ op: "claim" });
    const [start] = await claimed;
    assert.equal(start.id, action.id);
    const exited = once(claimant, "exit");
    claimant.disconnect();
    assert.deepEqual(await exited, [0, null]);
    if (proof === "accepted") await write(start);
    store.close();
    store = openStore(path, scope);
    const pending = store.recover(facts());
    assert.equal(pending.graph.tasks[0].status, "uncertain");
    assert.equal(pending.graph.attempts[0].grant, action.intent.grant);
    assert.equal(store.claim(action.id, facts()), undefined);
    assert.deepEqual(send("after-loss", { kind: "tick" }).actions, []);
    const attempt = action.intent.attempt;
    if (proof === "accepted") {
      assert.deepEqual(audit().map(record => record.id), [action.id]);
      send("record", { kind: "receipt", action: action.id, evidence: "accepted" });
      assert.equal(store.read().graph.tasks[0].status, "active");
      assert.equal(store.read().graph.tasks[0].result, undefined);
      assert.deepEqual(store.unresolved(facts()), []);
    } else if (proof === "rejected") {
      // The claimant exited, and the only send boundary was never crossed.
      // An empty read alone is tested independently in the unknown case.
      assert.deepEqual(audit(), []);
      send("fenced", { kind: "receipt", action: action.id, evidence: "rejected" });
      assert.equal(store.read().graph.tasks[0].status, "failed");
      assert.equal(send("recover", { kind: "retry", task: "job", epoch: 0 }, "A").outcome, "applied");
      const [replacement] = send("new", { kind: "tick" }).actions;
      assert.notEqual(replacement.intent.attempt, attempt);
      await write(store.claim(replacement.id, facts()));
      send("record", { kind: "receipt", action: replacement.id, evidence: "accepted" });
      assert.deepEqual(audit().map(record => record.id), [replacement.id]);
      assert.deepEqual(store.unresolved(facts()), []);
    } else {
      assert.deepEqual(audit(), []);
      assert.equal(send("retry", { kind: "retry", task: "job", epoch: 0 }, "A").outcome, "stale");
      assert.deepEqual(send("still-lost", { kind: "tick" }).actions, []);
      assert.deepEqual(store.unresolved(facts()), [
        { action: action.id, task: "job", target: "W", reason: "unknown", next: "reconcile" },
      ]);
    }
    assert.equal(audit().length, proof === "unknown" ? 0 : 1);
    t.diagnostic(JSON.stringify({ proof, writes: audit().map(r => r.id), unresolved: store.unresolved(facts()).length }));
  });
}
