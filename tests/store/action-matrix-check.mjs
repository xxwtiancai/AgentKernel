import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export const phases = [
  "before-commit", "after-commit", "after-claim", "received",
  "before-result-commit", "after-result-commit", "notified", "control",
];
export const kinds = ["resume", "cancel", "inspect", "redeliver"];

export function supported(kind, { lookup, dedup }) {
  return (kind !== "inspect" || lookup) && (kind !== "redeliver" || dedup);
}

export function check(row) {
  const { kind, point, caps, hit, before, final, calls, effects } = row;
  assert.ok(kinds.includes(kind));
  assert.ok(typeof caps.lookup === "boolean" && typeof caps.dedup === "boolean");
  if (!supported(kind, caps)) {
    assert.equal(point, "refused");
    assert.equal(before.state, "unknown");
    assert.equal(before.pending, 1);
    assert.equal(row.admitted, false);
    assert.deepEqual(calls, []);
    if (kind === "redeliver") {
      assert.equal(effects.length, 1);
      assert.equal(effects[0].id, row.firstAccepted);
    } else assert.deepEqual(effects, []);
    return;
  }
  const step = phases.indexOf(point);
  assert.ok(step >= 0);
  assert.ok(hit.id && hit.operation && hit.pid > 0);
  assert.equal(hit.point, point);
  assert.equal(hit.signal, point === "control" ? null : "SIGKILL");
  assert.equal(hit.exited, point === "control" ? 0 : null);
  assert.equal(before.calls, (step >= 3 ? 1 : 0) + (step >= 6 ? 1 : 0));
  assert.equal(before.committed, step >= 5);
  assert.equal(before.state, [null, "ready", "inflight", "inflight", "inflight", "ready", "inflight", null][step]);
  if (before.state === "inflight") {
    assert.equal(row.frozen, true);
    assert.equal(row.unresolved, 1);
    assert.equal(row.reclaim, false);
  }
  if (["received", "before-result-commit", "notified"].includes(point)) {
    assert.equal(row.resolution, caps.lookup ? "lookup" : "operator");
  }
  if (kind === "redeliver") {
    assert.ok(caps.dedup && row.expiredRefused && row.staleRefused);
  }
  if (kind === "inspect") assert.ok(caps.lookup);
  assert.equal(final.pending, 0);
  assert.equal(final.held, 0);
  assert.equal(final.status, kind === "cancel" ? "cancelled" : "succeeded");
  assert.equal(final.result, kind === "cancel" ? null : "PATCH");
  assert.equal(final.notification, "accepted");
  assert.equal(effects.length, 2);
  const [work, notice] = effects;
  const expected = point !== "after-claim" ? kind :
    ({ resume: "replacement", cancel: "operator-stop", inspect: "operator-lookup", redeliver: "redeliver" })[kind];
  assert.equal(work.kind, expected);
  assert.equal(work.target, "worker");
  assert.equal(work.body, kind === "cancel" ? "stopped" : "PATCH");
  assert.equal(notice.kind, "notification");
  assert.equal(notice.target, "owner");
  assert.equal(notice.body, work.body);
  assert.ok(work.id && notice.id && work.id !== notice.id);
  assert.equal(hit.operation === work.id, expected === kind);
  if (kind === "cancel") {
    assert.ok(work.process > 0);
    assert.equal(work.exit, "SIGTERM");
  }
  assert.deepEqual(calls.map(c => c.id), [work.id, notice.id]);
  assert.deepEqual(calls.map(c => c.target), ["worker", "owner"]);
  assert.equal(calls[0].intent.kind, ({
    replacement: "start", "operator-lookup": "inspect", "operator-stop": "cancel", redeliver: "deliver",
  })[expected] ?? expected);
  assert.equal(calls[1].intent.kind, "deliver");
  assert.equal(calls[1].body, notice.body);
  if (step >= 5 && step < 7) assert.equal(hit.id, notice.id);
  else assert.equal(hit.id, hit.operation);
  if (kind === "redeliver") {
    assert.equal(row.firstAccepted, work.id);
    assert.equal(calls[0].generation, step === 2 ? 3 : 2);
    assert.equal(row.businessWrites, 1);
  }
}

function controls() {
  const sample = {
    kind: "resume", point: "received", caps: { lookup: true, dedup: false },
    hit: { id: "send", operation: "send", pid: 8, point: "received", signal: "SIGKILL", exited: null },
    before: { calls: 1, committed: false, state: "inflight" }, frozen: true, unresolved: 1, reclaim: false,
    resolution: "lookup",
    effects: [{ kind: "resume", target: "worker", id: "send", body: "PATCH" },
      { kind: "notification", target: "owner", id: "notice", body: "PATCH" }],
    calls: [{ id: "send", target: "worker", intent: { kind: "resume" } },
      { id: "notice", target: "owner", body: "PATCH", intent: { kind: "deliver" } }],
    final: { pending: 0, held: 0, status: "succeeded", result: "PATCH", notification: "accepted" },
  };
  check(sample);
  const changes = [
    x => x.effects.pop(), x => x.effects.push(x.effects[0]), x => x.effects.reverse(),
    x => { x.hit.signal = null; }, x => { x.hit.id = "foreign"; }, x => { x.hit.point = "control"; },
    x => { x.effects[0].target = "other"; }, x => { x.effects[1].body = "wrong"; },
    x => { x.effects[1].id = "send"; }, x => { x.before.calls = 2; }, x => { x.before.committed = true; },
    x => { x.final.held = 1; }, x => { x.final.pending++; }, x => { x.reclaim = true; },
    x => { x.frozen = false; }, x => { x.unresolved = 0; }, x => { x.final.notification = "unknown"; },
    x => { x.kind = "inspect"; x.caps.lookup = false; }, x => { x.kind = "redeliver"; },
    x => { x.calls[0].intent.kind = "start"; }, x => { x.resolution = "operator"; },
  ];
  for (const mutate of changes) {
    const row = structuredClone(sample);
    mutate(row);
    assert.throws(() => check(row), assert.AssertionError);
  }
  console.log(JSON.stringify({ valid: true, rejected: changes.length }));
}

if (import.meta.main) {
  if (!process.argv[2]) controls();
  else {
    const seen = new Set(), cuts = {}, scopes = new Set(), operations = new Map();
    for (const line of readFileSync(process.argv[2], "utf8").trimEnd().split("\n")) {
      const row = JSON.parse(line);
      check(row);
      const { kind, point, caps, repeat } = row;
      assert.ok([1, 2, 3].includes(repeat));
      assert.equal(row.scope, [kind, Number(caps.lookup), Number(caps.dedup), repeat].join("-"));
      if (point !== "refused") {
        const original = operations.get(row.scope);
        if (original) assert.equal(row.hit.operation, original);
        else operations.set(row.scope, row.hit.operation);
      }
      const key = [kind, point, caps.lookup, caps.dedup, repeat].join("/");
      assert.ok(!seen.has(key));
      seen.add(key);
      scopes.add(row.scope);
      cuts[point] = (cuts[point] ?? 0) + 1;
    }
    assert.equal(scopes.size, 48);
    assert.equal(operations.size, 36);
    assert.equal(new Set(operations.values()).size, 36);
    assert.equal(seen.size, 300);
    assert.equal(cuts.refused, 12);
    for (const point of phases) assert.equal(cuts[point], 36);
    console.log(JSON.stringify({ samples: seen.size, cuts, deniedProfiles: ["inspect without lookup", "redeliver without dedup"] }));
  }
}
