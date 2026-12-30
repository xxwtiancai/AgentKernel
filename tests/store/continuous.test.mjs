import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openAllocator } from "agentkernel-scheduler/sqlite";

function fixture(t, capacity = 1) {
  const dir = mkdtempSync(join(tmpdir(), "ak-fair-"));
  const trace = join(dir, "effects.jsonl");
  const path = join(dir, "queue.sqlite");
  const queue = openAllocator(path, "shared");
  const writer = openAllocator(path, "shared");
  const registrations = new Map();
  const live = new Map();
  const capacityBlockedAtMs = [];
  let nowMs = 0, version = 0;
  t.after(async () => {
    for (const child of live.keys()) if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await Promise.allSettled(live.values());
    writer.close();
    queue.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function resize(size) {
    queue.configure(++version, [{ id: "account", capacity: size, used: 0 }]);
  }
  resize(capacity);

  function enqueue(tenant, parent, manual = false) {
    const id = [tenant, parent, manual ? "manual" : "ordinary", registrations.size].join("/");
    const item = { id, scope: "project-" + tenant, holder: id, instance: "worker-" + id, tenant, parent,
      enqueuedAtMs: nowMs, needs: [{ pool: "account", units: 1 }], manual,
      priority: manual ? 10_000 + registrations.size : 0 };
    (tenant === "A" ? writer : queue).enqueue(item);
    registrations.set(id, item);
    return id;
  }

  function step() {
    nowMs++;
    const result = queue.step({ id: "cycle-" + nowMs, budget: 1, leaseMs: 100, policy: "fair" }, nowMs);
    if (result.status === "idle") {
      assert.ok(result.reasons.length > 0);
      assert.ok(result.reasons.every(r => r.code === "capacity" && r.pool === "account"));
      capacityBlockedAtMs.push(nowMs);
    }
    return result;
  }

  async function start() {
    const result = step();
    assert.equal(result.status, "reserved");
    const { grant } = result;
    const request = registrations.get(grant.request.id);
    assert.deepEqual(grant.request, request);
    const { scope, holder, instance } = request;
    const identity = { scope, holder, instance, authorized: true };
    assert.equal(writer.claim(grant, nowMs, identity), true);
    assert.equal(queue.claim(grant, nowMs, identity), false);
    const child = fork(new URL("./continuous-receiver.mjs", import.meta.url), [trace, request.id, grant.id]);
    const exit = once(child, "exit");
    live.set(child, exit);
    async function barrier(operation) {
      const response = once(child, "message");
      if (operation) child.send(operation);
      const [observed] = await Promise.race([response, exit.then(() => {
        throw new Error("Receiver exited before the barrier");
      })]);
      assert.deepEqual(observed, { pid: child.pid, request: request.id, grant: grant.id });
    }
    await barrier();
    assert.equal(queue.observe(grant, "running", identity), true);
    return {
      probe: () => barrier("probe"),
      async finish() {
        child.send("finish");
        assert.deepEqual(await exit, [0, null]);
        live.delete(child);
        assert.equal(queue.observe(grant, "exited", identity), true);
      },
    };
  }

  const effects = () => readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const starts = () => effects().filter(e => e.event === "start").map(e => registrations.get(e.request));
  function audit(expected) {
    const events = effects();
    assert.equal(events.length, expected * 2);
    const issued = events.filter(e => e.event === "start");
    assert.equal(issued.length + capacityBlockedAtMs.length, nowMs);
    assert.equal(new Set(issued.map(e => e.grant)).size, expected);
    assert.equal(new Set(issued.map(e => e.request)).size, expected);
    for (const { pid, request, grant } of issued) {
      assert.deepEqual(events.filter(e => e.grant === grant),
        [{ pid, request, grant, event: "start" }, { pid, request, grant, event: "finish" }]);
    }
    const active = new Set();
    let peak = 0;
    for (const event of events) {
      if (event.event === "start") active.add(event.pid);
      else assert.ok(active.delete(event.pid));
      peak = Math.max(peak, active.size);
    }
    assert.equal(peak, capacity);
    assert.deepEqual(writer.read().held, []);
    t.diagnostic(JSON.stringify({ cycles: nowMs, capacityBlockedAtMs, peak, effects: events }));
  }
  return { enqueue, resize, start, starts, step, audit, snapshot: () => writer.read() };
}

function bounded(values, siblings) {
  assert.ok(values.length >= siblings.length);
  for (let i = 0; i <= values.length - siblings.length; i++) {
    assert.deepEqual(values.slice(i, i + siblings.length).sort(), [...siblings].sort());
  }
}

test("F08 repeated manual insertions consume tenant and parent opportunities on one shared slot",
  { timeout: 15000 }, async t => {
    const h = fixture(t);
    const tenants = ["A", "B"], parents = ["compile", "review"];
    for (let i = 0; i < 16; i++) {
      for (const tenant of tenants) {
        for (const parent of parents) {
          h.enqueue(tenant, parent, true);
          if (i % 4 === 0) h.enqueue(tenant, parent);
        }
      }
      const active = await h.start();
      assert.equal(h.step().status, "idle");
      await active.finish();
    }
    h.audit(16);
    const observed = h.starts();
    bounded(observed.map(item => item.tenant), tenants);
    for (const tenant of tenants) {
      const rows = observed.filter(item => item.tenant === tenant);
      bounded(rows.map(item => item.parent), parents);
      for (const parent of parents) bounded(rows.filter(item => item.parent === parent)
        .map(item => item.manual), [true, false]);
    }
  });

for (const axis of ["tenant", "parent"]) {
  test("F08 new manual " + axis + " groups cannot displace a frozen round",
    { timeout: 15000 }, async t => {
      const h = fixture(t);
      const groups = [];
      function joinGroup(name, manual) {
        groups.push(name);
        // Four requests keep each group eligible through all three rounds.
        for (let n = 0; n < 4; n++) {
          h.enqueue(axis === "tenant" ? name : "A", axis === "parent" ? name : "compile", manual);
        }
      }
      joinGroup("A", false);
      joinGroup("B", false);
      let count = 0;
      for (const size of [2, 3, 6]) {
        const frozen = groups.slice();
        assert.equal(frozen.length, size);
        for (let i = 0; i < size; i++) {
          if (count) joinGroup("new-" + count, true);
          const active = await h.start();
          await active.finish();
          count++;
        }
        const observed = h.starts().slice(count - size).map(item => item[axis]);
        assert.deepEqual(observed.sort(), frozen.sort());
      }
      h.audit(11);
    });
}

test("M08.4 shrinking from three slots to one keeps workers alive and expansion starts the waiting domain",
  { timeout: 15000 }, async t => {
    const h = fixture(t, 3);
    const a = [h.enqueue("A", "one"), h.enqueue("A", "two"), h.enqueue("A", "three")];
    const holders = [await h.start(), await h.start(), await h.start()];
    const b = h.enqueue("B", "next");
    async function blocked() {
      const result = h.step();
      assert.equal(result.status, "idle");
      assert.deepEqual(result.reasons, [{ id: b, code: "capacity", pool: "account" }]);
      await Promise.all(holders.map(item => item.probe()));
      assert.deepEqual(h.starts().map(item => item.id), a);
      const state = h.snapshot();
      assert.equal(state.pools[0].used, holders.length);
      assert.deepEqual(state.held.map(item => item.phase), holders.map(() => "running"));
    }
    await blocked();
    h.resize(1);
    await blocked();
    await holders.shift().finish();
    await blocked();
    h.resize(3);
    const last = await h.start();
    await Promise.all(holders.map(item => item.probe()));
    assert.deepEqual(h.starts().map(item => item.id), [...a, b]);
    assert.equal(h.snapshot().pools[0].used, 3);
    await last.finish();
    await Promise.all(holders.map(item => item.finish()));
    h.audit(4);
  });
