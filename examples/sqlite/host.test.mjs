import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openHost } from "./host.mjs";

const caps = { routes: ["queue", "wake"], lookup: true, dedup: false, cancel: true };
const allowed = () => true; // All fixtures below use pre-authorized test identities.
const event = (id, actor, fact, scope = "project") => ({ schema: 1, scope, id, actor, fact });
const submit = (task, to = "worker") => ({
  kind: "submit", task, to, lane: task, input: "ref/" + task, after: [],
});
const tick = id => event(id, "@host", { kind: "tick" });
const receipt = (id, action, evidence) =>
  event(id, "@host", { kind: "receipt", action: action.id, evidence });
const commit = (host, e) => host.apply(e, host.read().revision);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "agentkernel-"));
  const path = join(dir, "host.db");
  const open = new Set();
  const ctx = {
    nowMs: 100, capacity: 1, admission: "kernel", eligible: [],
    targets: {
      lead: { state: "busy", caps },
      worker: { state: "idle", caps },
      other: { state: "idle", caps },
    },
  };
  function connect(scope = "project") {
    const host = openHost(path, scope, () => ctx);
    open.add(host);
    return host;
  }
  function reopen(host) {
    host.close();
    open.delete(host);
    return connect();
  }
  t.after(() => {
    for (const host of open) host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { path, ctx, connect, reopen };
}

function reserve(host, ctx) {
  commit(host, event("submit", "lead", submit("a")));
  ctx.eligible = ["a"];
  commit(host, tick("start"));
  ctx.eligible = [];
  const [start] = host.read().pending;
  assert.equal(start.intent.kind, "start");
  return start;
}

test("replay returns the original receipt across restarts and rejects conflicting content", t => {
  const { ctx, connect, reopen } = fixture(t);
  const first = connect();
  const start = reserve(first, ctx);
  const restored = reopen(first);
  const before = restored.read();
  const reordered = { after: [], input: "ref/a", lane: "a", to: "worker", task: "a", kind: "submit" };
  assert.equal(restored.apply(event("submit", "lead", reordered), 0), 1);
  assert.throws(() => restored.apply(event("submit", "lead", submit("b")), 0), /event conflict/);
  assert.deepEqual(restored.read(), before);
  assert.equal(restored.claim(start.id, allowed).id, start.id);
  assert.equal(restored.claim(start.id, allowed), undefined);
});

test("receipt identity includes the authorized actor and scope", t => {
  const { connect } = fixture(t);
  const a = connect();
  const b = connect("elsewhere");
  commit(a, event("same", "lead", submit("a")));
  commit(a, event("same", "other", submit("b")));
  const foreign = event("same", "lead", submit("c"), "elsewhere");
  assert.throws(() => commit(a, foreign), /scope mismatch/);
  commit(b, foreign);
  assert.deepEqual(a.read().tasks.map(task => task.id), ["a", "b"]);
  assert.deepEqual(b.read().tasks.map(task => task.id), ["c"]);
});

test("two connections contest one slot and a stale writer must re-read", t => {
  const { ctx, connect } = fixture(t);
  const a = connect();
  const b = connect();
  commit(a, event("one", "lead", submit("one")));
  commit(a, event("two", "lead", submit("two", "other")));
  const revision = b.read().revision;
  ctx.eligible = ["one"];
  a.apply(tick("first"), revision);
  ctx.eligible = ["two"];
  assert.throws(() => b.apply(tick("second"), revision), /revision conflict/);
  commit(b, tick("second"));
  const state = b.read();
  assert.deepEqual(state.attempts.map(attempt => attempt.task), ["one"]);
  assert.equal(state.pending.length, 1);
  const [start] = state.pending;
  assert.ok(b.claim(start.id, allowed));
  assert.equal(a.claim(start.id, allowed), undefined);
});

test("a failed receipt insert rolls back the reservation and outbox together", t => {
  const { path, ctx, connect, reopen } = fixture(t);
  const host = connect();
  commit(host, event("submit", "lead", submit("a")));
  const before = host.read();
  ctx.eligible = ["a"];
  const fault = new DatabaseSync(path);
  try {
    fault.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON receipts
                BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`);
    assert.throws(() => commit(host, tick("dispatch")), /injected write failure/);
    fault.exec("DROP TRIGGER reject_receipt");
  } finally {
    fault.close();
  }
  const restored = reopen(host);
  assert.deepEqual(restored.read(), before);
  commit(restored, tick("dispatch"));
  assert.equal(restored.read().pending.length, 1);
});

test("a stop committed before a crash fences a worker's cached start", t => {
  const { ctx, connect, reopen } = fixture(t);
  const first = connect();
  const start = reserve(first, ctx);
  const { task, epoch } = start.guard;
  commit(first, event("stop", "lead", { kind: "stop", task, epoch }));
  const restored = reopen(first);
  assert.equal(restored.claim(start.id, allowed), undefined);
  assert.equal(restored.read().tasks[0].status, "cancelled");
});

test("losing the provider response after claim leads to inspection, not a second start", t => {
  const { ctx, connect, reopen } = fixture(t);
  const first = connect();
  const start = reserve(first, ctx);
  const calls = [first.claim(start.id, allowed)];
  const restored = reopen(first);
  // The previous dispatcher is gone. Its durable claim does not prove acceptance or failure.
  const [lost] = restored.read().pending;
  assert.equal(lost.state, "inflight");
  assert.equal(restored.claim(lost.id, allowed), undefined);
  commit(restored, receipt("disconnect", lost, "unknown"));
  const uncertain = reopen(restored);
  ctx.eligible = ["a"];
  commit(uncertain, tick("recover"));
  assert.equal(uncertain.read().attempts[0].grant, start.intent.grant);
  for (const action of uncertain.read().pending) {
    const claimed = uncertain.claim(action.id, allowed);
    if (claimed) calls.push(claimed);
  }
  assert.deepEqual(calls.map(call => call.intent.kind), ["start", "inspect"]);
  assert.equal(calls[1].intent.original, start.id);
  commit(uncertain, receipt("lookup", lost, "accepted"));
  assert.equal(uncertain.read().attempts[0].phase, "running");
  assert.equal(uncertain.read().attempts.length, 1);
});

test("a saved result survives a crash but a held recipient cannot be notified", t => {
  const { ctx, connect, reopen } = fixture(t);
  const first = connect();
  const start = reserve(first, ctx);
  assert.ok(first.claim(start.id, allowed));
  commit(first, receipt("ack", start, "accepted"));
  commit(first, event("report", "worker", {
    kind: "report", attempt: start.intent.attempt, outcome: "succeeded", result: "ref/done",
  }));
  const restored = reopen(first);
  const [delivery] = restored.read().pending;
  assert.equal(delivery.intent.kind, "deliver");
  ctx.targets.lead.state = "held";
  assert.equal(restored.claim(delivery.id, allowed), undefined);
  assert.equal(restored.read().tasks[0].result, "ref/done");
  ctx.targets.lead.state = "busy";
  assert.equal(restored.claim(delivery.id, () => false), undefined);
  assert.equal(restored.claim(delivery.id, allowed).id, delivery.id);
});

test("a message replay cannot be claimed after the provider deduplication key expires", t => {
  const { ctx, connect, reopen } = fixture(t);
  ctx.targets.lead = { state: "busy", caps: { ...caps, dedup: true } };
  const first = connect();
  commit(first, event("notify", "worker", { kind: "post", mail: {
    id: "q", kind: "note", from: "worker", to: "lead", body: "ref/notice",
  } }));
  const [mail] = first.read().pending;
  first.claim(mail.id, allowed);
  commit(first, receipt("lost", mail, "unknown"));
  commit(first, event("retry", "@host", { kind: "redeliver", action: mail.id, validUntilMs: 200 }));
  const restored = reopen(first);
  ctx.nowMs = 200;
  assert.equal(restored.claim(mail.id, allowed), undefined);
  assert.equal(restored.read().mail.length, 1);
});
