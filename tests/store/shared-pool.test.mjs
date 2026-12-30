import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";

const host = "@host";
const pool = { id: "shared ' workers", capacity: 1 };
const options = { pool };
const facts = (principal = host, capacity = 2) => ({
  principal, instance: principal, generation: 1, namespace: "pool", mode: "L2",
  policy: "frozen", authorized: true, capacity, nowMs: 1, targets: {
    W: { instance: "W", state: "idle", caps: { routes: [], lookup: true, dedup: false, cancel: true } },
  },
});
const event = (scope, id, fact = { kind: "tick" }, actor = host) => ({ schema: 2, scope, id, actor, fact });
const submit = (store, scope, task = "T") => store.apply(event(scope, "submit-" + task,
  { kind: "submit", task, lane: task, to: "W", input: "process", after: [] }, "owner"), facts("owner"));
const tick = (store, scope, id, limit) => store.apply(event(scope, id), facts(host, limit)).actions;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-shared-"));
  const path = join(dir, "pool.sqlite");
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function open(scope, config = options, source = path) {
    const store = openStore(source, scope, config);
    stores.push(store);
    return store;
  }
  return { path, open, receiver: join(dir, "calls.jsonl") };
}

test("F01 two scopes racing for a single SQLite slot execute once, including after recovery", async t => {
  const { open, path, receiver } = fixture(t);
  const scopes = ["first", "second"];
  for (const scope of scopes) submit(open(scope), scope);
  const children = scopes.map(() => fork(new URL("./shared-pool-child.mjs", import.meta.url)));
  t.after(() => {
    for (const child of children) if (child.exitCode === null && !child.signalCode) child.kill();
  });
  const exits = children.map(child => once(child, "exit"));
  const receive = (child, index) => Promise.race([once(child, "message").then(([value]) => value),
    exits[index].then(() => { throw new Error("Writer exited before the barrier"); })]);
  const opened = children.map(receive);
  children.forEach((child, i) => child.send({ path, scope: scopes[i], options, receiver,
    command: event(scopes[i], "race"), facts: facts() }));
  assert.deepEqual(await Promise.all(opened), [1, 1]);
  const responses = children.map(receive);
  for (const child of children) child.send("commit");
  const planned = await Promise.all(responses);
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  const effects = readFileSync(receiver, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(effects.length, 1);
  assert.deepEqual(planned.sort(), [0, 1]);
  const [{ scope, id, intent: { attempt, grant } }] = effects;
  const other = scopes.find(s => s !== scope);
  const winner = open(scope), loser = open(other);
  assert.equal(winner.recover(facts()).graph.tasks[0].status, "uncertain");
  assert.deepEqual(tick(loser, other, "unknown"), []);
  winner.apply(event(scope, "verify", { kind: "receipt", action: id, evidence: "accepted" }), facts());
  const done = winner.apply(event(scope, "done", { kind: "report", attempt, grant,
    result: "ok", outcome: "succeeded" }, "W"), facts("W"));
  assert.equal(done.outcome, "applied");
  assert.deepEqual(tick(loser, other, "waiting-for-exit"), []);
  const release = event(scope, "release", { kind: "release", grant });
  assert.equal(winner.apply(release, facts()).outcome, "applied");
  const [next] = tick(loser, other, "retry");
  assert.equal(loser.claim(next.id, facts()).state, "inflight");
  assert.equal(winner.apply(release, facts()).outcome, "duplicate");
  assert.equal(winner.apply({ ...release, id: "stale" }, facts()).outcome, "stale");
  submit(winner, scope, "next");
  assert.deepEqual(tick(winner, scope, "after-stale-release"), []);
  t.diagnostic(JSON.stringify({ scopes: scopes.length, starts: effects.length, reservedBy: scope, next: other }));
});

test("M07.1 rolling back the host transaction also returns the reserved slot", t => {
  const { path, open } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const a = open("A", options, db);
  const b = open("B");
  submit(a, "A");
  submit(b, "B");
  const before = a.read();
  let id;
  assert.throws(() => transaction(db, () => {
    const [start] = tick(a, "A", "start");
    id = start.id;
    assert.throws(() => a.claim(id, facts()), /outermost commit/);
    throw new Error("host veto");
  }), /host veto/);
  assert.deepEqual(a.read(), before);
  assert.equal(a.claim(id, facts()), undefined);
  assert.equal(tick(b, "B", "start").length, 1);
  assert.deepEqual(tick(a, "A", "start"), []);
});

test("F01 a failed conditional commit cannot take capacity from a later multi-task dispatch", t => {
  const { open } = fixture(t);
  const config = { pool: { id: "pair", capacity: 2 } };
  const a = open("A", config), b = open("B", config);
  submit(a, "A");
  submit(b, "B", "first");
  submit(b, "B", "second");
  submit(b, "B", "third");
  const before = a.read();
  assert.throws(() => a.apply(event("A", "stale"), facts(), 0), { code: "conflict" });
  assert.deepEqual(a.read(), before);
  assert.equal(tick(b, "B", "both", 3).length, 2);
  assert.deepEqual(tick(a, "A", "full"), []);
  assert.deepEqual(tick(b, "B", "still-full", 3), []);
  const stop = event("B", "cancel", { kind: "stop", task: "first", epoch: 0 }, "owner");
  assert.equal(b.apply(stop, facts("owner")).outcome, "applied");
  assert.equal(tick(a, "A", "freed").length, 1);
  assert.deepEqual(tick(b, "B", "last", 3), []);
});

test("M07.1 malformed pool keys and limits cannot enable an unbounded reservation", t => {
  const { path, open } = fixture(t);
  for (const bad of [{ id: "" }, { id: "a\0b" }, { id: "\ud800" },
    { capacity: -1 }, { capacity: 0.5 }, { capacity: 2 ** 53 }, { capacity: Infinity }]) {
    assert.throws(() => openStore(path, "A", { pool: { ...pool, ...bad } }), TypeError);
  }
  const zero = open("A", { pool: { ...pool, capacity: 0 } });
  submit(zero, "A");
  assert.deepEqual(tick(zero, "A", "full"), []);
  assert.throws(() => tick(zero, "A", "invalid", Infinity), RangeError);
  assert.equal(zero.read().graph.tasks[0].status, "ready");
});

test("F01 the pool policy is durable, immutable and cannot adopt a live private domain", t => {
  const { path, open } = fixture(t);
  const first = open("A");
  submit(first, "A");
  const config = { pool: { ...pool } };
  const second = open("B", config);
  config.pool.capacity = 100;
  submit(second, "B");
  assert.equal(tick(first, "A", "start").length, 1);
  assert.deepEqual(tick(second, "B", "start"), []);
  assert.throws(() => openStore(path, "A"), /pool/i);
  assert.throws(() => openStore(path, "A", { pool: { id: "other", capacity: 1 } }), /pool/i);
  assert.throws(() => openStore(path, "C", { pool: { ...pool, capacity: 2 } }), /capacity/i);
  const legacy = open("legacy", {});
  submit(legacy, "legacy");
  assert.equal(tick(legacy, "legacy", "run").length, 1);
  assert.throws(() => openStore(path, "legacy", options), /pool/i);
  assert.equal(legacy.read().graph.attempts.length, 1);
  const isolated = open("separate", { pool: { id: "different", capacity: 1 } });
  submit(isolated, "separate");
  assert.deepEqual(tick(isolated, "separate", "no-host-room", 0), []);
  assert.equal(tick(isolated, "separate", "available").length, 1);
});
