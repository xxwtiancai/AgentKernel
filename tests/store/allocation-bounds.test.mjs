import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openAllocator } from "agentkernel-scheduler/sqlite";

const needs = (...keys) => keys.map(pool => ({ pool, units: 1 }));
const owner = name => ({ holder: name, scope: "domain", instance: "runner-" + name });
const actor = name => ({ ...owner(name), authorized: true });
const request = (name, lock) => ({
  ...owner(name), id: name, tenant: "tenant", parent: "group", enqueuedAtMs: 1,
  needs: needs("turn", lock),
});
const parent = { ...request("parent", "worktree"), turnPool: "turn" };
const tick = id => ({ id, budget: 1, leaseMs: 100 });
const capacities = worktree => ["turn", "worktree", "snapshot"].map(id =>
  ({ id, capacity: id === "worktree" ? worktree : 1, used: 0 }));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "alloc-wait-"));
  const handles = [];
  const open = (name = "shared") => {
    const queue = openAllocator(join(dir, "pool.sqlite"), name);
    handles.push(queue);
    return queue;
  };
  t.after(() => {
    for (const queue of handles) queue.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const queue = open();
  queue.configure(1, capacities(1));
  queue.enqueue(parent);
  const { grant } = queue.step(tick("parent"), 1);
  assert.equal(queue.claim(grant, 1, actor("parent")), true);
  assert.equal(queue.observe(grant, "running", actor("parent")), true);
  return { dir, queue, open, grant };
}

function hold(dir, name) {
  const path = join(dir, name);
  const handle = openSync(path, "wx");
  return () => {
    closeSync(handle);
    unlinkSync(path);
  };
}

function runChild(dir, queue, id, lock) {
  const { grant } = queue.step(tick(id), 5);
  assert.equal(grant.request.id, "child");
  assert.equal(queue.claim(grant, 5, actor("child")), true);
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { openSync, closeSync, unlinkSync, appendFileSync } from "node:fs";
    const lock = process.argv[1];
    const handles = [openSync("turn", "wx"), openSync(lock, "wx")];
    appendFileSync("effects", "child:" + lock + "\\n");
    handles.forEach(handle => closeSync(handle));
    unlinkSync(lock);
    unlinkSync("turn");
  `, lock], { cwd: dir, timeout: 5000 });
  assert.equal(queue.observe(grant, "exited", actor("child")), true);
}

for (const lock of ["worktree", "snapshot"]) {
  test("M09.3 a single-slot parent retains its worktree while the child needs " + lock, t => {
    const { dir, queue, open, grant } = fixture(t);
    const effects = join(dir, "effects");
    const releaseTurn = hold(dir, "turn");
    const releaseWorktree = hold(dir, "worktree");
    appendFileSync(effects, "parent\n");
    const child = request("child", lock);
    queue.enqueue(child);
    assert.equal(queue.step(tick("busy"), 2).status, "idle");
    releaseTurn();
    const wait = { child, turnReleased: true };
    assert.equal(queue.park(grant, wait, actor("parent")), true);
    queue.close();
    const restored = open();
    assert.equal(restored.park(grant, wait, actor("parent")), false);
    assert.deepEqual(restored.read().pools.map(p => p.used), [0, 1, 0]);
    assert.equal(restored.read().held[0].parkedFor, "child");
    if (lock === "worktree") {
      const blocked = restored.step(tick("same"), 3);
      assert.equal(blocked.status, "idle");
      assert.deepEqual(blocked.reasons, [{ id: "child", code: "deadlock", pool: "worktree" }]);
      assert.equal(readFileSync(effects, "utf8"), "parent\n");
      assert.equal(existsSync(join(dir, "worktree")), true);
    } else {
      runChild(dir, restored, "isolated", lock);
      assert.equal(existsSync(join(dir, "worktree")), true);
      assert.deepEqual(restored.read().pools.map(p => p.used), [0, 1, 0]);
    }
    releaseWorktree();
    assert.equal(restored.observe(grant, "exited", actor("parent")), true);
    if (lock === "worktree") runChild(dir, restored, "freed", lock);
    assert.equal(readFileSync(effects, "utf8"), "parent\nchild:" + lock + "\n");
    assert.deepEqual(restored.read().pools.map(p => p.used), [0, 0, 0]);
  });
}

test("M09.3 releasing a turn requires a live parent and an exact local waiting edge", t => {
  const { queue, grant, open } = fixture(t);
  const child = request("child", "worktree");
  const other = open("other");
  other.enqueue(child);
  const wait = { child, turnReleased: true };
  const identity = actor("parent");
  assert.equal(queue.park(grant, wait, identity), false);
  queue.enqueue(child);
  const before = queue.read();
  assert.equal(queue.park(grant, wait, actor("child")), false);
  assert.equal(queue.park(grant, wait, { ...identity, authorized: false }), false);
  assert.equal(queue.park({ ...grant, id: "foreign" }, wait, identity), false);
  assert.equal(queue.park(grant, { ...wait, turnReleased: false }, identity), false);
  assert.equal(queue.park(grant, { ...wait, child: { ...child, instance: "other" } }, identity), false);
  assert.deepEqual(queue.read(), before);
  assert.equal(queue.park(grant, wait, identity), true);
  assert.equal(queue.step(tick("restricted"), 2, undefined,
    [{ id: "child", code: "denied" }]).reasons[0].code, "denied");
  queue.configure(2, capacities(2));
  assert.equal(queue.step(tick("shared"), 2).grant.request.id, "child");
});

test("M08.5 the allocator owns membership in a frozen cycle", t => {
  const { queue } = fixture(t);
  for (const deferred of [true, false]) {
    assert.throws(() => queue.enqueue({ ...request("child", "snapshot"), deferred }), TypeError);
  }
  assert.throws(() => queue.enqueue({ ...request("child", "snapshot"), turnPool: "other" }), TypeError);
  assert.deepEqual(queue.read().queued, []);
});
