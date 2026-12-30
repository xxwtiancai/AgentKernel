import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openPostgres } from "agentkernel-scheduler/postgres";
import { connect } from "./client.mjs";

const host = "@host";
function facts(principal = host) {
  return {
    mode: "L2", namespace: "handover", generation: 1, policy: "v1", capacity: 1, nowMs: 0,
    principal, instance: principal, authorized: true,
    targets: { worker: { instance: "worker", state: "idle",
      caps: { routes: [], lookup: true, dedup: false, cancel: true } } },
  };
}
const event = (scope, id, fact, actor = host) => ({ schema: 2, scope, id, fact, actor });

test("16 a late PostgreSQL release cannot clear the grant held by the next scope", async t => {
  const pool = { id: randomUUID(), capacity: 1 };
  const dir = mkdtempSync(join(tmpdir(), "pg-slots-"));
  const receiver = join(dir, "effects.jsonl");
  const stores = new Map();
  const workers = new Set();
  const clients = [];
  t.after(async () => {
    for (const child of workers) if (child.exitCode === null && !child.signalCode) child.kill();
    for (const store of stores.values()) await store.close();
    for (const client of clients) await client.end();
    rmSync(dir, { recursive: true, force: true });
  });
  const scopes = [randomUUID(), randomUUID(), randomUUID()];
  for (const scope of scopes) {
    const client = await connect();
    clients.push(client);
    const store = await openPostgres(client, scope, { pool });
    stores.set(scope, store);
    const job = { kind: "submit", task: "T", lane: "L", to: "worker", input: "review", after: [] };
    assert.equal((await store.apply(event(scope, "submit", job, "editor"), facts("editor"))).outcome, "applied");
  }
  const audit = () => readFileSync(receiver, "utf8").trim().split("\n").map(JSON.parse);
  async function compete(ids, id) {
    const peers = ids.map(scope => {
      const child = fork(new URL("./store-child.mjs", import.meta.url));
      workers.add(child);
      const exit = once(child, "exit");
      const reply = () => Promise.race([once(child, "message").then(([value]) => value),
        exit.then(() => { throw new Error("Writer exited before its reply"); })]);
      const opened = reply();
      child.send({ scope, pool, receiver, facts: facts(), command: event(scope, id, { kind: "tick" }) });
      return { child, exit, reply, opened };
    });
    const versions = await Promise.all(peers.map(p => p.opened));
    if (ids.length > 1) assert.equal(new Set(versions.map(v => v.revision)).size, 1);
    const responses = peers.map(p => p.reply());
    for (const { child } of peers) child.send("commit");
    const results = await Promise.all(responses);
    for (const { exit } of peers) assert.deepEqual(await exit, [0, null]);
    return results.filter(row => row.executed).map(row => row.scope);
  }
  async function finish(effect) {
    const { scope, id, intent: { attempt, grant } } = effect;
    const store = stores.get(scope);
    const ack = event(scope, "ack", { kind: "receipt", action: id, evidence: "accepted" });
    assert.equal((await store.apply(ack, facts())).outcome, "applied");
    const report = event(scope, "result", { kind: "report", attempt, grant, outcome: "succeeded", result: "ok" }, "worker");
    assert.equal((await store.apply(report, facts("worker"))).outcome, "applied");
    const release = event(scope, "release", { kind: "release", grant });
    assert.equal((await store.apply(release, facts())).outcome, "applied");
    return release;
  }

  const contender = scopes[2];
  const initial = await compete(scopes.slice(0, 2), "race");
  assert.equal(initial.length, 1);
  const [winner] = initial;
  const second = scopes.slice(0, 2).find(scope => scope !== winner);
  assert.deepEqual(audit().map(row => row.scope), [winner]);
  const old = await finish(audit()[0]);
  assert.deepEqual(await compete([second], "acquire"), [second]);
  const held = await stores.get(second).read();
  assert.deepEqual(audit().map(row => row.scope), [winner, second]);
  assert.equal(held.graph.attempts[0].grant, audit()[1].intent.grant);
  assert.notEqual(held.graph.attempts[0].grant, old.fact.grant);
  assert.equal((await stores.get(winner).apply(old, facts())).outcome, "duplicate");
  assert.equal((await stores.get(winner).apply({ ...old, id: "late" }, facts())).outcome, "stale");
  assert.deepEqual(await compete([contender], "still-occupied"), []);
  assert.deepEqual(await stores.get(second).read(), held);
  assert.deepEqual((await stores.get(contender).read()).graph.attempts, []);
  assert.deepEqual(audit().map(row => row.scope), [winner, second]);
  await finish(audit()[1]);
  assert.deepEqual(await compete([contender], "after-confirmed-exit"), [contender]);
  assert.deepEqual(audit().map(row => row.scope), [winner, second, contender]);
  t.diagnostic(JSON.stringify({ writersAtBarrier: 2, startsAtBarrier: initial.length,
    writesBeforeRelease: 2, completedSequence: audit().map(row => scopes.indexOf(row.scope)) }));
});
