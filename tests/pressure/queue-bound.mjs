import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statfsSync } from "node:fs";
import { freemem, tmpdir } from "node:os";
import { join } from "node:path";
import { openAllocator } from "agentkernel-scheduler/sqlite";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.platform, "linux");
const dir = mkdtempSync(join(tmpdir(), "queue-bound-"));
const start = performance.now();
const memoryLimit = Math.min(10 * 1024 ** 3, Math.floor(freemem() * 0.75));
function checkResources() {
  const { bavail, bsize } = statfsSync(dir);
  assert.ok(bavail * bsize >= 2 * 1024 ** 3);
  assert.ok(process.resourceUsage().maxRSS * 1024 <= memoryLimit);
  assert.ok(performance.now() - start < 600000);
}
const job = n => ({
  id: "job-" + n, scope: n % 2 ? "west" : "east", holder: "worker-" + n, instance: "runner-" + n,
  tenant: n % 2 ? "west" : "east", parent: "group", enqueuedAtMs: 0,
  needs: [{ pool: "one", units: 1 }],
});
const identity = n => ({
  authorized: true, scope: n % 2 ? "west" : "east", holder: "worker-" + n, instance: "runner-" + n,
});
const cycle = id => ({ id, budget: 1, leaseMs: 200 });
const full = { name: "RangeError", code: "queue_full", limit: 10000 };
const path = join(dir, "work.sqlite");
const handles = [];
function open(name = "shared") {
  const handle = openAllocator(path, name);
  handles.push(handle);
  return handle;
}
try {
  checkResources();
  const writers = [open(), open()];
  writers[0].configure(1, [{ id: "one", capacity: 1, used: 0 }]);
  for (let i = 1; i <= 10000; i++) {
    assert.equal(writers[i % 2].enqueue(job(i)), i);
    if (i % 500 === 0) checkResources();
  }
  const fillMs = performance.now() - start;
  writers.forEach(writer => writer.close());
  const a = open();
  const b = open();
  assert.throws(() => a.enqueue(job(10001)), full);
  assert.equal(b.enqueue(job(10000)), 10000);
  assert.throws(() => b.enqueue({ ...job(10000), priority: 42 }), /conflict/);
  assert.deepEqual(a.read().queued.map(row => row.id),
    Array.from({ length: 10000 }, (_, i) => "job-" + (i + 1)));
  assert.equal(open("independent").enqueue(job(10001)), 1);
  assert.equal(a.step(cycle("veto"), 1, () => false).status, "refused");
  assert.throws(() => b.enqueue(job(10001)), full);
  assert.equal(b.cancel("job-2", identity(1)), false);
  assert.throws(() => a.enqueue(job(10001)), full);
  assert.equal(b.cancel("job-2", identity(2)), true);
  assert.equal(a.enqueue(job(10001)), 10001);
  assert.equal(b.enqueue(job(2)), 2);
  assert.throws(() => b.enqueue(job(10002)), full);
  const { grant } = a.step(cycle("turn"), 2);
  assert.equal(grant.request.id, "job-1");
  assert.equal(b.enqueue(job(10002)), 10002);
  assert.equal(b.enqueue(job(1)), 1);
  assert.throws(() => a.enqueue(job(10003)), full);
  const state = open().read();
  assert.equal(state.held.length, 1);
  assert.equal(state.queued.length, 10000);
  assert.equal(state.pools[0].used, 1);
  assert.deepEqual(state.queued.map(row => row.order), Array.from({ length: 10000 }, (_, i) => i + 3));
  checkResources();
  console.log(JSON.stringify({ scope: "M08.4 SQLite queue bound", version: process.version,
    sharedWriters: writers.length, fillMs, elapsedMs: performance.now() - start,
    memoryLimit, maxRSSKiB: process.resourceUsage().maxRSS, rejection: full,
    queued: state.queued.length, reserved: state.held.length, lastOrder: state.queued.at(-1).order }));
} finally {
  for (const handle of handles) handle.close();
  rmSync(dir, { recursive: true, force: true });
}
