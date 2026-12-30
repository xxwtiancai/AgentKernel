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
const targets = Object.fromEntries(["editor", "worker"].map(name => [name, {
  state: "idle", instance: name, caps: { routes: ["queue"], lookup: true, dedup: false, cancel: true },
}]));
function facts(principal = host) {
  return { principal, instance: principal, authorized: true, mode: "L2", generation: 1, policy: "live",
    namespace: "postgres", capacity: 2, nowMs: 10, targets };
}
const event = (scope, id, fact, actor = host) => ({ schema: 2, scope, actor, id, fact });
const submit = scope => event(scope, "submit", {
  kind: "submit", to: "worker", task: "T", lane: "T", after: [], input: "review 'one' $2\n第二行",
}, "editor");
const tick = (scope, id = "start") => event(scope, id, { kind: "tick" });
const apply = (store, command) => store.apply(command, facts(command.actor));
const poolOfOne = () => ({ id: randomUUID(), capacity: 1 });

async function fixture(t, scope, pool) {
  const client = await connect();
  t.after(() => client.end());
  const store = await openPostgres(client, scope, pool ? { pool } : {});
  t.after(() => store.close());
  return store;
}

async function race(t, entries) {
  const dir = mkdtempSync(join(tmpdir(), "pg-claim-"));
  const receiver = join(dir, "observed.jsonl");
  const children = entries.map(() => fork(new URL("./store-child.mjs", import.meta.url)));
  t.after(() => {
    for (const child of children) if (child.exitCode === null && !child.signalCode) child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  const exits = children.map(child => once(child, "exit"));
  const reply = (child, i) => Promise.race([once(child, "message").then(([msg]) => msg),
    exits[i].then(([code, signal]) => { throw new Error("Worker exited early " + (signal ?? code)); })]);
  const opened = children.map(reply);
  children.forEach((child, i) => child.send({ ...entries[i], facts: facts(), receiver }));
  const revisions = (await Promise.all(opened)).map(row => row.revision);
  assert.equal(revisions[0], revisions[1]);
  const answers = children.map(reply);
  for (const child of children) child.send("commit");
  const results = await Promise.all(answers);
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  const effects = readFileSync(receiver, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(effects.length, 1);
  assert.equal(results.filter(row => row.executed).length, 1);
  assert.equal(results.find(row => row.executed).scope, effects[0].scope);
  return { results, effects };
}

test("M07.1 committed keys, payloads and scope boundaries survive PostgreSQL reconnect", async t => {
  const scope = randomUUID() + "' $1; -- 中文";
  const first = await fixture(t, scope);
  const input = submit(scope);
  const original = await apply(first, input);
  assert.equal(original.outcome, "applied");
  await first.close();
  await assert.rejects(first.read());
  const a = await fixture(t, scope), b = await fixture(t, scope);
  const before = await b.read();
  assert.equal(before.graph.tasks[0].input, input.fact.input);
  assert.equal((await apply(a, input)).outcome, "duplicate");
  assert.equal((await apply(b, { ...input, fact: { ...input.fact, input: "changed" } })).outcome, "conflict");
  await assert.rejects(a.apply(input, { ...facts("editor"), authorized: false }));
  await assert.rejects(apply(a, submit(randomUUID())));
  assert.deepEqual(await b.read(), before);
  const [action] = (await a.apply(tick(scope), facts(), before.graph.revision)).actions;
  await assert.rejects(b.apply(tick(scope, "old"), facts(), before.graph.revision), { code: "conflict" });
  assert.equal((await apply(b, tick(scope))).outcome, "duplicate");
  assert.equal(await b.claim(action.id, { ...facts(), authorized: false }), undefined);
  const { effects: [effect] } = await race(t, [a, b].map(() => ({ scope, ready: action })));
  assert.equal(effect.id, action.id);
  assert.equal((await b.read()).graph.pending[0].state, "inflight");
  assert.equal(await a.claim(action.id, facts()), undefined);
});

test("F01 two processes in different domains reserve one shared slot and retain it during R10", async t => {
  const pool = poolOfOne();
  const scopes = [randomUUID(), randomUUID()];
  const domains = new Map();
  for (const scope of scopes) {
    const store = await fixture(t, scope, pool);
    await apply(store, submit(scope));
    domains.set(scope, store);
  }
  const { effects, results } = await race(t, scopes.map(scope => ({ scope, pool, command: tick(scope) })));
  const [effect] = effects;
  assert.equal(results.filter(r => r.planned).length, 1);
  const winner = effect.scope, other = scopes.find(scope => scope !== winner);
  const loser = domains.get(other);
  assert.equal((await loser.read()).graph.tasks[0].status, "ready");
  const restored = await fixture(t, winner, pool);
  const recovered = await restored.recover(facts());
  assert.equal(recovered.graph.tasks[0].status, "uncertain");
  assert.deepEqual(await restored.unresolved(facts()), [
    { action: effect.id, target: "worker", task: "T", reason: "unknown", next: "reconcile" },
  ]);
  assert.deepEqual(await restored.recover(facts()), recovered);
  assert.equal(await restored.claim(effect.id, facts()), undefined);
  assert.deepEqual((await apply(loser, tick(other, "waiting"))).actions, []);
  const { attempt, grant } = effect.intent;
  await apply(restored, event(winner, "confirm", { kind: "receipt", action: effect.id, evidence: "accepted" }));
  const report = event(winner, "done", { kind: "report", attempt, grant, result: "OK", outcome: "succeeded" }, "worker");
  const done = await apply(restored, report);
  assert.equal(done.actions[0].intent.kind, "deliver");
  assert.deepEqual((await apply(loser, tick(other, "before-exit"))).actions, []);
  const release = event(winner, "release", { kind: "release", grant });
  assert.equal((await apply(restored, release)).outcome, "applied");
  assert.equal((await apply(restored, release)).outcome, "duplicate");
  const [next] = (await apply(loser, tick(other, "after-exit"))).actions;
  assert.equal(next.intent.kind, "start");
  assert.equal((await loser.claim(next.id, facts())).state, "inflight");
  assert.deepEqual(await restored.unresolved(facts()), []);
  t.diagnostic(JSON.stringify({ scopes: scopes.length, startsAtBarrier: results.filter(r => r.planned).length,
    externalWritesAtBarrier: effects.length, recovered: recovered.graph.tasks[0].status, afterRelease: next.intent.kind }));
});

test("R11 late reports remain visible once after cancellation and cannot free an occupied slot", async t => {
  const scope = randomUUID(), pool = poolOfOne();
  const owner = await fixture(t, scope, pool);
  await apply(owner, submit(scope));
  const [start] = (await apply(owner, tick(scope))).actions;
  const { attempt, grant } = (await owner.claim(start.id, facts())).intent;
  await apply(owner, event(scope, "ack", { kind: "receipt", action: start.id, evidence: "accepted" }));
  const [cancel] = (await apply(owner, event(scope, "stop", { kind: "stop", task: "T", epoch: 0 }, "editor"))).actions;
  await owner.claim(cancel.id, facts());
  const reopened = await fixture(t, scope, pool);
  const unknown = await reopened.recover(facts());
  const late = event(scope, "late", { kind: "report", attempt, grant, result: "x".repeat(8192), outcome: "succeeded" }, "worker");
  assert.equal((await apply(reopened, late)).outcome, "stale");
  assert.equal((await apply(owner, late)).outcome, "stale");
  assert.deepEqual((await reopened.history(facts())).map(row => row.event), [late]);
  await assert.rejects(reopened.history(facts("worker")));
  assert.deepEqual(await reopened.read(), unknown);
  assert.equal(unknown.graph.attempts[0].grant, grant);
  const exit = await apply(reopened, event(scope, "exit", { kind: "stopped", attempt, grant }));
  assert.equal(exit.next.graph.tasks[0].status, "cancelled");
  assert.equal(exit.next.graph.attempts[0].grant, undefined);
  assert.deepEqual(exit.next.graph.mail, []);
});

test("M07.1 a rejected journal append rolls back the pool counter, action and receipt together", async t => {
  const scope = randomUUID(), peer = randomUUID(), pool = poolOfOne();
  const owner = await fixture(t, scope, pool);
  const alternate = await fixture(t, peer, pool);
  const sql = await connect();
  t.after(() => sql.end());
  await apply(owner, submit(scope));
  await apply(alternate, submit(peer));
  const before = await owner.read();
  await sql.query("INSERT INTO agentkernel_pg_journal(scope, revision, entry) VALUES ($1, $2, $3)",
    [scope, before.graph.revision + 1, "fault"]);
  await assert.rejects(apply(owner, tick(scope)), { code: "23505" });
  assert.deepEqual(await owner.read(), before);
  assert.equal((await apply(alternate, tick(peer))).actions.length, 1);
  await assert.rejects(openPostgres(sql, scope), /pool/i);
  await assert.rejects(openPostgres(sql, scope, { pool: { ...pool, capacity: 2 } }), /capacity/i);
});

test("M07.1 a connection with outstanding writes cannot be adopted or committed", async t => {
  const client = await connect();
  t.after(() => client.end());
  await client.query("CREATE TEMPORARY TABLE host_pending (value integer)");
  const scope = randomUUID();
  await client.query("BEGIN READ ONLY");
  await assert.rejects(openPostgres(client, scope), /dedicated idle/);
  assert.equal((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
  await client.query("ROLLBACK");
  await client.query("BEGIN");
  await assert.rejects(openPostgres(client, scope), /dedicated idle/);
  await client.query("INSERT INTO host_pending VALUES (1)");
  await assert.rejects(openPostgres(client, scope), /dedicated idle/);
  assert.deepEqual((await client.query("SELECT value FROM host_pending")).rows, [{ value: 1 }]);
  await client.query("ROLLBACK");
  assert.deepEqual((await client.query("SELECT value FROM host_pending")).rows, []);
  const store = await openPostgres(client, scope);
  await assert.rejects(openPostgres(client, randomUUID()), /already in use/);
  await store.close();
  assert.deepEqual((await client.query("SELECT 1 AS live")).rows, [{ live: 1 }]);
});

test("F02 a verified late key cannot settle another task or become a different command after reconnect", async t => {
  const scope = randomUUID();
  const a = await fixture(t, scope);
  const first = submit(scope);
  await apply(a, first);
  await apply(a, { ...first, id: "second", fact: { ...first.fact, task: "B", lane: "B" } });
  const starts = (await apply(a, tick(scope))).actions;
  assert.deepEqual(starts.map(action => action.intent.task), ["T", "B"]);
  for (const start of starts) {
    assert.ok(await a.claim(start.id, facts()));
    await apply(a, event(scope, "accepted-" + start.intent.task,
      { kind: "receipt", action: start.id, evidence: "accepted" }));
  }
  await apply(a, event(scope, "stop", { kind: "stop", task: "T", epoch: 0 }, "editor"));
  const before = await a.read();
  const key = "late-" + "k".repeat(4096);
  const report = ({ intent: { attempt, grant } }, result) => event(scope, key,
    { kind: "report", attempt, grant, result, outcome: "succeeded" }, "worker");
  const original = report(starts[0], "first");
  const replacement = report(starts[1], "second");
  const changed = report(starts[0], "altered");
  const unrelated = event(scope, key, { kind: "post", mail: {
    kind: "note", from: "worker", to: "editor", id: "note", body: "not a report",
  } }, "worker");
  await assert.rejects(a.apply(original, { ...facts("worker"), authorized: false }));
  const reassigned = { ...targets, worker: { ...targets.worker, instance: "other" } };
  assert.equal((await a.apply(original, { ...facts("worker"), targets: reassigned })).outcome, "stale");
  assert.deepEqual(await a.history(facts()), []);
  assert.equal((await apply(a, original)).outcome, "stale");
  assert.deepEqual(await a.read(), before);
  const b = await fixture(t, scope);
  await assert.rejects(b.apply(changed, { ...facts("worker"), authorized: false }));
  assert.equal((await apply(b, original)).outcome, "stale");
  for (const command of [changed, replacement, unrelated]) {
    const refusal = await apply(b, command);
    assert.equal(refusal.outcome, "conflict");
    assert.deepEqual(refusal.actions, []);
    assert.deepEqual(refusal.next, before);
  }
  assert.deepEqual(await a.read(), before);
  assert.deepEqual((await b.history(facts())).map(row => row.event), [original]);
  const sql = await connect();
  t.after(() => sql.end());
  await sql.query("UPDATE agentkernel_pg_late SET command_key = NULL WHERE scope = $1", [scope]);
  assert.equal((await apply(a, changed)).outcome, "conflict");
  const upgraded = await fixture(t, scope);
  assert.equal((await apply(upgraded, replacement)).outcome, "conflict");
  assert.deepEqual((await sql.query(
    "SELECT command_key IS NOT NULL AS indexed FROM agentkernel_pg_late WHERE scope = $1", [scope])).rows,
  [{ indexed: true }]);
  assert.deepEqual(await upgraded.read(), before);
  const next = await a.apply(replacement, { ...facts("worker"), namespace: "other" });
  assert.equal(next.outcome, "applied");
  assert.equal(next.next.graph.tasks[1].result, "second");
});
