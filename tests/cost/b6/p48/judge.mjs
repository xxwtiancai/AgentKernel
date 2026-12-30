import assert from "node:assert/strict";
import { scenarios } from "./inputs.mjs";

const refusals = {
  "round-robin": {},
  "full-idle": { A3: "full" },
  "zero-wait": { A2: "full", C1: "full" },
  "global-full": { D1: "full" },
  "tenant-backlog": { B1: "full" },
  expire: { B1: "timeout" },
  callback: { A1: "callback" },
};

export function inspect(spec, observation) {
  const { name, events, elapsedMs } = observation;
  assert.equal(name, spec.name);
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 5000);
  assert.ok(events.length <= 1000);
  const expected = [...spec.held, ...spec.arrivals, ...(spec.afterWait ? [spec.afterWait] : [])];
  const failures = refusals[name];
  const active = new Set();
  const offered = new Map();
  const starts = [];
  const ended = new Set();
  const receipts = new Map();
  const waitMs = [];
  const backlog = {};
  const receiptMs = {};
  let release = false, peak = 0, last = 0;
  for (const [kind, id, ms, result] of events) {
    assert.ok(Number.isFinite(ms) && last <= ms && ms <= elapsedMs);
    last = ms;
    if (kind === "release") {
      assert.equal(release, false);
      assert.equal(id, "all");
      assert.equal(offered.size, expected.length);
      const occupants = ["full-idle", "zero-wait"].includes(name) ? ["A1", "B1"] : spec.held;
      assert.deepEqual([...active].sort(), occupants);
      for (const [job, reason] of Object.entries(failures)) {
        if (reason !== "callback") assert.equal(receipts.get(job), reason);
      }
      for (const job of offered.keys()) {
        if (active.has(job) || receipts.has(job)) continue;
        backlog[job[0]] = (backlog[job[0]] ?? 0) + 1;
      }
      assert.ok(Object.values(backlog).reduce((a, b) => a + b, 0) <= spec.pending);
      release = true;
      continue;
    }
    if (kind === "offer") {
      assert.equal(release, false);
      assert.equal(id, expected[offered.size]);
      if (!spec.held.includes(id)) assert.ok(spec.held.every(job => active.has(job)));
      if (id === spec.afterWait) assert.equal(receipts.get(spec.waitFor), "timeout");
      offered.set(id, ms);
      continue;
    }
    assert.ok(offered.has(id) && !receipts.has(id));
    if (kind === "start") {
      assert.ok(!starts.includes(id) && !["full", "timeout"].includes(failures[id]));
      assert.ok(active.size < spec.slots);
      assert.ok([...active].filter(job => job[0] === id[0]).length < spec.perLane);
      starts.push(id);
      active.add(id);
      peak = Math.max(peak, active.size);
      waitMs.push(ms - offered.get(id));
    } else if (kind === "end") {
      assert.ok(release && active.delete(id));
      assert.equal(result, id === spec.fault ? "callback" : "done");
      ended.add(id);
    } else {
      assert.equal(kind, "receipt");
      const reason = failures[id];
      assert.equal(result, reason ?? "processed:" + id);
      if (reason === "timeout") assert.ok(ms - offered.get(id) >= spec.timeoutMs - 2);
      if (reason === "full" || reason === "timeout") assert.ok(!release && !starts.includes(id));
      else assert.ok(ended.has(id));
      receipts.set(id, result);
      receiptMs[id] = ms - offered.get(id);
    }
  }
  assert.ok(release && !active.size);
  assert.equal(receipts.size, expected.length);
  assert.equal(peak, spec.slots);
  for (const lane of new Set(expected.map(job => job[0]))) {
    const eligible = id => id[0] === lane && !["full", "timeout"].includes(failures[id]);
    assert.deepEqual(starts.filter(eligible), expected.filter(eligible));
  }
  if (name === "round-robin") {
    const order = starts.slice(1);
    assert.equal(order.length, 200);
    for (let i = 1; i < order.length; i++) assert.notEqual(order[i][0], order[i - 1][0]);
  }
  return { name, offered: offered.size, callbacks: starts.length, peak, failures, backlog, receiptMs,
    completed: receipts.size - Object.keys(failures).length, longestWaitMs: Math.max(...waitMs), elapsedMs };
}

export function grade(rows) {
  assert.equal(rows.length, scenarios.length * 2);
  return ["cold", "warm"].map((phase, i) => {
    const results = scenarios.map((spec, index) => {
      const row = rows[scenarios.length * i + index];
      assert.equal(row.phase, phase);
      return inspect(spec, row);
    });
    return { phase, results };
  });
}
