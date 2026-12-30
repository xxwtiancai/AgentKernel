import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openAllocator, transaction } from "agentkernel-scheduler/sqlite";

const cycle = (id, budget = 1) => ({ id, budget, leaseMs: 20 });
const pools = (capacity = 1, used = 0) => [
  { id: "account", capacity, used },
  { id: "A", capacity: 1, used: 0 },
  { id: "B", capacity: 1, used: 0 },
];
const request = (scope, suffix = "") => ({
  id: scope + suffix, scope, instance: "instance-" + scope, tenant: scope, parent: "task",
  holder: "holder-" + scope + suffix, enqueuedAtMs: 0,
  needs: [{ pool: "account", units: 1 }, { pool: scope, units: 1 }],
});

const owner = (scope, suffix = "") => ({
  authorized: true, scope, holder: "holder-" + scope + suffix, instance: "instance-" + scope,
});

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-allocation-"));
  const path = join(dir, "shared.sqlite");
  const all = [];
  t.after(() => {
    for (const handle of all) handle.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const open = (source = path) => {
    const queue = openAllocator(source, "shared");
    all.push(queue);
    return queue;
  };
  return { path, marker: join(dir, "account"), trace: join(dir, "effects.jsonl"), open };
}

for (const order of ["AB", "BA"]) {
  test("C03 simultaneous processes, a suspended holder and late evidence " + order, async t => {
    const { path, marker, trace, open } = setup(t);
    const queue = open();
    queue.configure(1, pools());
    for (const scope of order) queue.enqueue(request(scope));
    const workers = [0, 1].map(() => fork(new URL("./allocation-child.mjs", import.meta.url)));
    t.after(() => {
      for (const child of workers) if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    });
    const exited = workers.map(child => once(child, "exit"));
    const receive = (child, index) => Promise.race([
      once(child, "message").then(([message]) => message),
      exited[index].then(() => { throw new Error("Allocator worker exited before barrier"); }),
    ]);
    const reads = workers.map(receive);
    const identity = owner(order[0]);
    workers.forEach((child, i) => child.send({ path, trace, marker, identity, cycle: { ...cycle("race-" + i), leaseMs: 500 } }));
    assert.deepEqual(await Promise.all(reads), [0, 0]);
    const writes = workers.map(receive);
    const now = Date.now();
    for (const child of workers) child.send(now);
    const results = await Promise.all(writes);
    assert.equal(results.filter(Boolean).length, 1);
    const index = results.findIndex(Boolean);
    const holder = workers[index];
    const grant = results[index];
    assert.equal(grant.request.scope, order[0]);
    assert.equal(holder.kill("SIGSTOP"), true);
    await new Promise(resolve => setTimeout(resolve, grant.expiresAtMs - Date.now() + 10));
    const recovered = open();
    assert.ok(Date.now() >= grant.expiresAtMs);
    assert.equal(existsSync(marker), true);
    const effects = readFileSync(trace, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(effects.length, 1);
    assert.deepEqual(effects[0].grant, grant);
    assert.equal(effects[0].pid, holder.pid);
    assert.ok(now <= effects[0].started && effects[0].started < grant.expiresAtMs);
    assert.equal(recovered.observe(grant, "unknown", identity), true);
    assert.equal(recovered.step(cycle("expired"), Date.now()).status, "idle");
    const wrong = { ...grant, request: { ...grant.request, instance: "replacement" } };
    assert.equal(recovered.observe(wrong, "exited", identity), false);
    assert.equal(recovered.claim(grant, Date.now(), identity), false);
    assert.deepEqual(recovered.read().held, [{ grant, phase: "unknown" }]);
    assert.equal(recovered.observe(grant, "running", identity), true);
    assert.equal(recovered.observe(grant, "not-started", identity), false);
    assert.equal(holder.kill("SIGCONT"), true);
    holder.send("exit");
    assert.deepEqual(await Promise.all(exited), [[0, null], [0, null]]);
    assert.equal(existsSync(marker), false);
    assert.equal(recovered.observe(grant, "exited", identity), true);
    const successor = fork(new URL("./allocation-child.mjs", import.meta.url));
    t.after(() => {
      if (successor.exitCode === null && !successor.signalCode) successor.kill("SIGKILL");
    });
    const done = once(successor, "exit");
    exited.push(done);
    const opened = receive(successor, 2);
    successor.send({ path, trace, marker, identity: owner(order[1]), cycle: { ...cycle("next"), leaseMs: 500 } });
    assert.equal(await opened, 0);
    const started = receive(successor, 2);
    successor.send(Date.now());
    const next = await started;
    assert.equal(next.request.scope, order[1]);
    for (const evidence of order === "AB" ? ["running", "not-started"] : ["not-started", "running"]) {
      assert.equal(recovered.observe(grant, evidence, identity), false);
    }
    assert.equal(recovered.observe(grant, "exited", identity), false);
    assert.deepEqual(recovered.read().held, [{ grant: next, phase: "inflight" }]);
    assert.equal(existsSync(marker), true);
    successor.send("exit");
    assert.deepEqual(await done, [0, null]);
    assert.equal(recovered.observe(next, "exited", owner(order[1])), true);
    const final = readFileSync(trace, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(final.map(effect => effect.grant), [grant, next]);
    assert.equal(final[1].pid, successor.pid);
    assert.ok(final[1].started < next.expiresAtMs);
    t.diagnostic(JSON.stringify({ order, effects: final }));
  });
}

test("M08.5 interrupted cycles preserve their budget, membership and committed grants", t => {
  const { open } = setup(t);
  const first = open();
  first.configure(1, pools(2));
  first.enqueue(request("A"));
  first.enqueue(request("B"));
  const batch = cycle("partial", 3);
  const a = first.step(batch, 1);
  assert.equal(a.status, "reserved");
  assert.equal(a.receipt.closed, false);
  first.close();
  const second = open();
  second.enqueue(request("A", "-later"));
  assert.equal(second.observe(a.grant, "not-started", owner("A")), true);
  assert.throws(() => second.step({ ...batch, budget: 4 }, 2));
  const b = second.step(batch, 2);
  assert.equal(b.grant.request.scope, "B");
  assert.equal(b.receipt.watermark, 2);
  assert.deepEqual(b.receipt.grants, [a.grant, b.grant]);
  const end = second.step(batch, 3);
  assert.equal(end.status, "idle");
  assert.equal(end.receipt.closed, true);
  const replay = open().step(batch, 1);
  assert.equal(replay.status, "replay");
  assert.deepEqual(replay.receipt, end.receipt);
  assert.equal(replay.grant, undefined);
  assert.equal(second.step(cycle("fresh"), 4).grant.request.id, "A-later");
});

test("K04 the host veto and a later outer rollback both restore the authority's turn", t => {
  const { open, path } = setup(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("CREATE TABLE accepted (id TEXT)");
  const queue = open(db);
  queue.configure(1, pools());
  queue.enqueue(request("A"));
  queue.enqueue(request("B"));
  const before = queue.read();
  const ticket = cycle("one");
  const rejected = queue.step(ticket, 0, grant => {
    db.prepare("INSERT INTO accepted VALUES (?)").run(grant.id);
    return false;
  });
  assert.equal(rejected.status, "refused");
  assert.equal(db.prepare("SELECT * FROM accepted").get(), undefined);
  assert.deepEqual(queue.read(), before);
  assert.throws(() => transaction(db, () => {
    const result = queue.step(ticket, 1, grant =>
      db.prepare("INSERT INTO accepted VALUES (?)").run(grant.id).changes === 1);
    assert.equal(result.grant.request.scope, "A");
    assert.throws(() => queue.claim(result.grant, 1, owner("A")));
    throw new Error("host rollback");
  }), /host rollback/);
  assert.deepEqual(queue.read(), before);
  assert.equal(db.prepare("SELECT * FROM accepted").get(), undefined);
  assert.throws(() => queue.step(ticket, 1, async () => true), TypeError);
  const accepted = queue.step(ticket, 1, grant =>
    db.prepare("INSERT INTO accepted VALUES (?)").run(grant.id).changes === 1);
  assert.equal(accepted.grant.request.scope, "A");
  assert.equal(db.prepare("SELECT * FROM accepted").get().id, accepted.grant.id);
  assert.equal(queue.step(ticket, 1).status, "replay");
  assert.equal(queue.claim(accepted.grant, 1, owner("A")), true);
  assert.equal(queue.claim(accepted.grant, 1, owner("A")), false);
});

test("F08 both domains receive every second opportunity across 200 committed cycles", t => {
  const { open } = setup(t);
  let queue = open();
  queue.configure(1, pools());
  for (const scope of ["A", "B"]) for (let n = 0; n < 100; n++) queue.enqueue(request(scope, "-" + n));
  for (let n = 0; n < 200; n++) {
    if (n === 89) {
      queue.close();
      queue = open();
    }
    const { grant } = queue.step(cycle("turn-" + n), n);
    assert.equal(grant.request.scope, n % 2 === 0 ? "A" : "B");
    const identity = owner(n % 2 === 0 ? "A" : "B", "-" + Math.floor(n / 2));
    assert.equal(queue.claim(grant, n, identity), true);
    assert.equal(queue.observe(grant, "exited", identity), true);
  }
  assert.deepEqual(queue.read().held, []);
  assert.deepEqual(queue.read().queued, []);
});

test("M08.4 external use and shrink suspend admission without killing live work", t => {
  const { open } = setup(t);
  const queue = open();
  queue.configure(1, pools(2, 1));
  queue.enqueue(request("A"));
  queue.enqueue(request("B"));
  const grant = queue.step(cycle("start"), 1).grant;
  assert.equal(queue.step(cycle("full"), 1).status, "idle");
  queue.configure(2, pools(1, 1));
  assert.equal(queue.claim(grant, 2, owner("A")), false);
  queue.configure(3, pools(1));
  assert.equal(queue.claim(grant, 3, owner("A")), true);
  assert.equal(queue.observe(grant, "running", owner("A")), true);
  queue.configure(4, pools(0));
  assert.throws(() => queue.configure(3, pools(4)));
  assert.throws(() => queue.configure(4, pools(4)));
  assert.equal(queue.step(cycle("shrunk"), 5).status, "idle");
  assert.equal(queue.read().held[0].phase, "running");
  queue.configure(5, pools(2));
  const next = queue.step(cycle("expanded"), 7).grant;
  assert.equal(next.request.id, "B");
  assert.equal(queue.claim(next, next.expiresAtMs, owner("B")), false);
  assert.equal(queue.observe(next, "not-started", owner("B")), true);
  assert.equal(queue.claim(next, 7, owner("B")), false);
  assert.equal(queue.observe(grant, "exited", owner("A")), true);
});

test("M09.3 reverse requests acquire all resources together and reject recursive ownership", t => {
  const { open } = setup(t);
  const queue = open();
  queue.configure(1, pools());
  const task = request("A");
  const reversed = { ...request("B"), needs: [...task.needs].reverse() };
  assert.equal(queue.enqueue(task), 1);
  assert.equal(queue.enqueue(task), 1);
  assert.throws(() => queue.enqueue({ ...task, parent: "other" }));
  assert.throws(() => queue.enqueue({ ...task, id: "recursive" }));
  assert.equal(queue.enqueue(reversed), 2);
  const grant = queue.step(cycle("first"), 0).grant;
  assert.equal(queue.step(cycle("wait"), 0).status, "idle");
  assert.deepEqual(queue.read().pools.map(p => p.used), [1, 1, 0]);
  assert.throws(() => queue.enqueue({ ...task, id: "recursive" }));
  assert.equal(queue.observe(grant, "not-started", owner("A")), true);
  assert.equal(queue.step(cycle("second"), 1).grant.request.id, "B");
  assert.equal(queue.cancel("B", owner("B")), false);
  queue.enqueue({ ...task, id: "next" });
  assert.equal(queue.cancel("next", owner("A")), true);
  assert.equal(queue.cancel("next", owner("A")), false);
  assert.equal(queue.step(cycle("done"), 2).status, "idle");
});

test("F08 a later configuration cannot wrap external use through an unlimited pool", t => {
  const { open } = setup(t);
  const queue = open();
  const near = pools(null, Number.MAX_SAFE_INTEGER - 1);
  queue.configure(2, near);
  queue.configure(2, near);
  assert.equal(open().read().version, 2);
  assert.throws(() => open().configure(1, near));
  assert.throws(() => open().configure(2, pools(null)));
  queue.enqueue(request("A"));
  queue.enqueue(request("B"));
  const grant = queue.step(cycle("one"), 1).grant;
  assert.equal(queue.read().pools[0].used, Number.MAX_SAFE_INTEGER);
  const before = queue.read();
  assert.throws(() => queue.step(cycle("two"), 2), RangeError);
  assert.throws(() => queue.configure(3, pools(null, Number.MAX_SAFE_INTEGER)), RangeError);
  assert.throws(() => queue.configure(3, near.slice(1)));
  assert.deepEqual(queue.read(), before);
  assert.equal(queue.observe(grant, "not-started", owner("A")), true);
  assert.equal(queue.step(cycle("two"), 2).grant.request.id, "B");
});

test("K04 a grant or request body alone does not authorize its holder", t => {
  const { open } = setup(t);
  const queue = open();
  queue.configure(1, pools());
  queue.enqueue(request("A"));
  queue.enqueue(request("B"));
  const { grant } = queue.step(cycle("first"), 1);
  const invalid = [undefined, {}, { ...owner("A"), authorized: false },
    { ...owner("A"), scope: "other" }, { ...owner("A"), holder: "other" },
    { ...owner("A"), instance: "replacement" }];
  for (const actor of invalid) {
    assert.equal(queue.cancel("B", actor), false);
    assert.equal(queue.claim(grant, 1, actor), false);
    assert.equal(queue.observe(grant, "not-started", actor), false);
  }
  const forged = { ...grant, request: { ...grant.request, instance: "replacement" } };
  assert.equal(queue.claim(forged, 1, invalid.at(-1)), false);
  assert.equal(queue.claim(grant, 1, owner("A")), true);
  for (const actor of invalid) assert.equal(queue.observe(grant, "exited", actor), false);
  assert.equal(queue.step(cycle("unconfirmed"), 500).status, "idle");
  assert.equal(queue.observe(grant, "exited", owner("A")), true);
  assert.equal(queue.step(cycle("released"), 501).grant.request.id, "B");
});

test("M08.5 expiry leaves outstanding claims visible and clock rollback cannot reopen them", t => {
  const { open } = setup(t);
  const queue = open();
  queue.configure(1, pools());
  queue.enqueue({ ...request("A"), expiresAtMs: 10 });
  queue.enqueue(request("B"));
  const { grant } = queue.step(cycle("expiring"), 1);
  assert.equal(grant.expiresAtMs, 10);
  assert.equal(queue.claim(grant, 10, owner("A")), false);
  assert.throws(() => queue.claim(grant, 9, owner("A")), RangeError);
  const restored = open();
  assert.equal(restored.step(cycle("waiting"), 11).status, "idle");
  assert.equal(restored.observe(grant, "exited", owner("A")), false);
  assert.equal(restored.observe(grant, "not-started", owner("A")), true);
  assert.equal(restored.step(cycle("agent"), 12).grant.request.id, "B");
});

test("TC02 temporary restrictions are checked before ranking and can be lifted between cycles", t => {
  const queue = setup(t).open();
  queue.configure(1, pools());
  queue.enqueue(request("A"));
  queue.enqueue(request("B"));
  const hold = [{ id: "A", code: "checkout" }];
  const dry = queue.step({ ...cycle("named"), requested: "A" }, 0, undefined, hold);
  assert.equal(dry.status, "idle");
  assert.deepEqual(dry.reasons, hold);
  const available = queue.step(cycle("other"), 1, undefined, hold);
  assert.equal(available.grant.request.scope, "B");
  assert.equal(queue.observe(available.grant, "not-started", owner("B")), true);
  assert.equal(queue.step(cycle("again"), 2).grant.request.scope, "A");
});

test("F08 reopening a cycle predating B cannot reset B's already earned place", t => {
  const { open, trace } = setup(t);
  let queue = open();
  queue.configure(1, pools());
  for (let i = 1; i <= 4; i++) queue.enqueue(request("A", String(i)));
  const cycles = ["old", "new", "old", "new"];
  for (const [i, name] of cycles.entries()) {
    if (i === 1) queue.enqueue(request("B", "1"));
    queue.close();
    queue = open();
    const { grant } = queue.step(cycle(name, 2), i);
    const { scope, id } = grant.request;
    const actor = owner(scope, id.slice(1));
    assert.equal(queue.claim(grant, i, actor), true);
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { appendFileSync } from "node:fs";
      appendFileSync(process.argv[1], process.argv[2] + "\\n", { flush: true });
    `, trace, id], { timeout: 3000 });
    assert.equal(child.status, 0);
    assert.equal(queue.observe(grant, "exited", actor), true);
  }
  assert.deepEqual(readFileSync(trace, "utf8").trim().split("\n"), ["A1", "A2", "A3", "B1"]);
  assert.equal(queue.step(cycle("old", 2), 4).status, "replay");
  assert.equal(queue.step(cycle("new", 2), 4).status, "replay");
});
