import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore } from "agentkernel-scheduler/sqlite";
import { openReports } from "./reports.mjs";
import { bindReceipts } from "./receipts/bridge.mjs";

const scope = "review";
const host = "@host";
const agent = "reviewer";
const caps = { routes: ["queue"], lookup: true, cancel: true, dedup: true };
const targets = Object.fromEntries(["A", "B", "lead", agent].map(name =>
  [name, { instance: name + "-1", state: "idle", caps }]));
const facts = (principal, extra = {}) => ({
  principal, instance: targets[principal]?.instance ?? host, authorized: true,
  namespace: "paseo", mode: "L2", generation: 1, policy: "default", nowMs: 100,
  capacity: 2, targets, ...extra,
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-reports-"));
  const file = join(dir, "application.sqlite");
  let db, store, reports;
  function reopen() {
    store?.close();
    db?.close();
    db = new DatabaseSync(file);
    store = openStore(db, scope);
    reports = openReports(db, scope);
  }
  t.after(() => {
    store?.close();
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  reopen();
  let sequence = 0;
  function apply(actor, fact) {
    return store.apply({ schema: 2, actor, id: String(++sequence), scope, fact }, facts(actor));
  }
  for (const account of ["A", "B"]) {
    apply(account, { kind: "submit", task: account, lane: account, to: agent, input: "Review", after: [] });
  }
  const starts = apply(host, { kind: "tick" }).actions;
  assert.deepEqual(starts.map(a => a.intent.task), ["A", "B"]);
  function reserve(index, extra = {}) {
    const action = starts[index];
    const account = action.intent.task;
    const request = {
      account, epoch: 1, operation: "same-id", source: "editor", body: "Review",
      artifact: Uint8Array.of(0, 255 - index, 65), ...extra,
    };
    const binding = reports.reserve(action.id, request, facts(host));
    const { attempt, grant } = action.intent;
    assert.equal(binding.task, account);
    assert.equal(binding.attempt, attempt);
    assert.equal(binding.grant, grant);
    assert.ok(binding.messageId);
    const caller = { agent, instance: targets[agent].instance, account, epoch: 1,
      callId: "tool-" + account, artifact: request.artifact.slice() };
    return {
      proof: { ...caller, messageId: binding.messageId },
      caller, report: { attempt, grant, result: "review-" + account, outcome: "succeeded" },
    };
  }
  function pair() {
    for (const action of starts) assert.ok(store.claim(action.id, facts(host)));
    const a = reserve(0);
    const b = reserve(1);
    assert.notEqual(a.proof.messageId, b.proof.messageId);
    return [a, b];
  }
  function denied(fn) {
    const before = store.read();
    assert.throws(fn, error => error instanceof Error && !(error instanceof assert.AssertionError));
    assert.deepEqual(store.read(), before);
  }
  return {
    apply, pair, reserve, reopen, denied, read: () => store.read(),
    bind: source => reports.bindCodex(source, facts(host)),
    queue: index => {
      const bridge = bindReceipts(store, () => facts(host));
      const submission = bridge.submission(starts[index].id);
      const { recipientId, messageId, text, owner } = submission;
      assert.equal(bridge.admit({ recipientId, prompt: text, messageIds: [messageId],
        caller: { account: { id: owner } }, admit: () => true }), true);
      db.exec("CREATE TABLE IF NOT EXISTS receiver (id TEXT PRIMARY KEY, recipient TEXT) STRICT");
      return { messageId, delivered: () => bridge.delivered({ recipientId, id: messageId }, item => {
        db.prepare("INSERT INTO receiver VALUES (?, ?)").run(item.id, item.recipientId);
        assert.equal(db.prepare("SELECT recipient FROM receiver WHERE id=?").get(messageId).recipient, agent);
      }) };
    },
    claim: i => store.claim(starts[i].id, facts(host)),
    accept: (proof, auth = facts(host)) => reports.accept(proof, auth),
    preview: (caller, payload, auth = facts(agent)) => reports.preview(caller, payload, auth),
    readonly(callback) {
      const changes = () => db.prepare("SELECT total_changes() n").get().n;
      const before = changes();
      db.exec("PRAGMA query_only = ON; BEGIN");
      try {
        callback();
        assert.equal(changes(), before);
        assert.equal(db.isTransaction, true);
      } finally {
        db.exec("ROLLBACK; PRAGMA query_only = OFF");
      }
    },
    report: (caller, payload, auth = facts(agent)) => reports.report(caller, payload, auth),
  };
}

test("HP15 a read-only report preview cannot settle, reserve or return executable actions", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  f.accept(a.proof);
  f.accept(b.proof);
  const before = f.read();
  f.readonly(() => {
    assert.deepEqual(f.preview(a.caller, a.report), { outcome: "applied", expectedRevision: before.graph.revision });
    f.denied(() => f.preview(a.caller, b.report));
    f.denied(() => f.preview(a.caller, a.report, facts(agent, { authorized: false })));
  });
  assert.deepEqual(f.read(), before);
  assert.equal(f.report(a.caller, a.report).outcome, "applied");
  assert.equal(f.preview(a.caller, a.report).outcome, "duplicate");
  assert.equal(f.report(b.caller, b.report).outcome, "applied");
});

test("HP15 the native receipt and report share one message identity and settle independently", async t => {
  const f = fixture(t);
  const queue = f.queue(0);
  const item = f.reserve(0);
  assert.equal(item.proof.messageId, queue.messageId);
  await queue.delivered();
  f.reopen();
  f.accept(item.proof);
  assert.equal(f.read().graph.tasks[0].status, "active");
  assert.equal(f.report(item.caller, item.report).outcome, "applied");
  assert.equal(f.read().graph.tasks[0].result, "review-A");
});

test("HP15 E2 identical text and operation from two accounts settle in reverse across reopen", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  f.accept(a.proof);
  f.accept(b.proof);
  f.apply("lead", { kind: "post", mail: {
    kind: "note", from: "lead", to: agent, id: "manual", body: "review-A",
  } });
  assert.equal(f.report(b.caller, b.report).outcome, "applied");
  assert.deepEqual(f.read().graph.tasks.map(task => task.result), [undefined, "review-B"]);
  f.reopen();
  const before = f.read();
  assert.equal(f.report(b.caller, b.report).outcome, "duplicate");
  assert.equal(f.report(b.caller, { ...b.report, result: "replacement" }).outcome, "conflict");
  assert.deepEqual(f.read(), before);
  f.apply("A", { kind: "handoff", task: "A", epoch: 0, to: "lead" });
  assert.equal(f.report(a.caller, a.report).outcome, "applied");
  const graph = f.read().graph;
  assert.deepEqual(graph.tasks.map(task => task.result), ["review-A", "review-B"]);
  assert.deepEqual(graph.mail.filter(m => m.kind === "result").map(m => [m.task, m.to, m.body]),
    [["B", "B", "review-B"], ["A", "lead", "review-A"]]);
});

test("HP15 E2 the trusted invocation cannot be replaced with another complete valid report", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  f.accept(a.proof);
  f.accept(b.proof);
  f.denied(() => f.report(a.caller, b.report));
  f.denied(() => f.report(b.caller, a.report));
  for (const change of [
    { callId: b.caller.callId }, { artifact: b.caller.artifact }, { account: "B" },
    { epoch: 2 }, { instance: "reviewer-2" }, { agent: "lead" },
  ]) f.denied(() => f.report({ ...a.caller, ...change }, a.report));
  const { callId, ...missing } = a.caller;
  f.denied(() => f.report(missing, { ...a.report, callId }));
  assert.equal(f.report(a.caller, a.report).outcome, "applied");
  assert.equal(f.report(b.caller, b.report).outcome, "applied");
});

test("HP15 E2 accepting a callback requires the claimed item and its exact input bytes", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  f.denied(() => f.report(a.caller, a.report));
  f.denied(() => f.accept({ ...a.proof, artifact: b.proof.artifact }));
  f.denied(() => f.accept({ ...a.proof, messageId: b.proof.messageId }));
  f.denied(() => f.accept({ ...a.proof, instance: "another-session" }));
  f.denied(() => f.accept(a.proof, facts(agent)));
  f.accept(a.proof);
  f.denied(() => f.accept({ ...b.proof, callId: a.proof.callId }));
  f.accept(b.proof);
  assert.equal(f.report(a.caller, a.report).outcome, "applied");
  assert.equal(f.report(b.caller, b.report).outcome, "applied");
});

test("HP14 E2 revocation applies before replay and leaves the other account usable", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  f.denied(() => f.accept(a.proof, facts(host, { authorized: false })));
  f.accept(a.proof);
  f.accept(b.proof);
  const revoked = facts(agent, { authorized: false });
  f.denied(() => f.report(a.caller, a.report, revoked));
  f.denied(() => f.report(a.caller, a.report, facts("lead")));
  assert.equal(f.report(b.caller, b.report).outcome, "applied");
  f.denied(() => f.report(b.caller, b.report, revoked));
  assert.deepEqual(f.read().graph.tasks.map(task => task.result), [undefined, "review-B"]);
});

test("HP15 E2 a reservation is stable on replay and cannot be rebound to altered input", t => {
  const f = fixture(t);
  f.denied(() => f.reserve(0));
  assert.ok(f.claim(0));
  const a = f.reserve(0);
  f.reopen();
  assert.deepEqual(f.reserve(0).proof, a.proof);
  f.denied(() => f.reserve(0, { body: "another instruction" }));
  f.denied(() => f.reserve(0, { artifact: Uint8Array.of(0, 254, 65) }));
  f.accept(a.proof);
  assert.equal(f.report(a.caller, a.report).outcome, "applied");
});

test("HP17 E2 a stopped attempt cannot settle after the report store reopens", t => {
  const f = fixture(t);
  const [a] = f.pair();
  f.accept(a.proof);
  f.apply("A", { kind: "stop", task: "A", epoch: 0 });
  f.reopen();
  const before = f.read();
  let decision;
  try {
    decision = f.report(a.caller, a.report);
  } catch (error) {
    assert.ok(error instanceof Error);
    assert.deepEqual(f.read(), before);
    return;
  }
  assert.equal(decision.outcome, "stale");
  assert.deepEqual(f.read(), before);
});

test("HP15 raw provider provenance never falls back to text or the first message in a batch", t => {
  const f = fixture(t);
  const [a, b] = f.pair();
  const bind = (item, turnId, callId) => ({
    ...item.caller, threadId: "shared", turnId, requestId: 9,
    submitted: [item.proof.messageId],
    inputs: [{ threadId: "shared", turnId, item: {
      type: "userMessage", id: "item-" + turnId, clientId: item.proof.messageId, content: [{ type: "text", text: "Review" }],
    } }],
    tool: { threadId: "shared", turnId, callId, tool: "ak_report", arguments: item.report },
  });
  const first = bind(a, "turn-a", "call-a");
  const second = bind(b, "turn-b", "call-b");
  const before = f.read();
  for (const content of [
    undefined, [], [{ type: "text", text: "Review " }], [{ type: "image", text: "Review" }],
    [{ type: "text", text: "Review" }, { type: "text", text: "injected" }],
  ]) {
    const changed = structuredClone(first);
    changed.inputs[0].item.content = content;
    assert.equal(f.bind(changed).outcome, "unknown");
  }
  for (const invalid of [
    { ...first, submitted: [a.proof.messageId, b.proof.messageId] },
    { ...first, inputs: [...first.inputs, ...second.inputs] },
    { ...first, inputs: [{ ...first.inputs[0], item: { ...first.inputs[0].item, clientId: null } }] },
    { ...first, tool: { ...first.tool, turnId: "turn-b" } },
    { ...first, tool: { ...first.tool, threadId: "other" } },
    { ...first, tool: { ...first.tool, tool: "other" } },
    { ...first, tool: { ...first.tool, arguments: b.report } },
    { ...first, tool: { ...first.tool, arguments: { ...a.report, callId: "forged" } } },
  ]) assert.equal(f.bind(invalid).outcome, "unknown");
  assert.deepEqual(f.read(), before);
  const one = f.bind(first);
  const two = f.bind({ ...second, tool: { ...second.tool, arguments: { result: b.report.result } } });
  assert.equal(one.outcome, "bound");
  assert.equal(two.outcome, "bound");
  assert.deepEqual(two.report, b.report);
  f.reopen();
  f.denied(() => f.report(one.caller, { ...a.report, result: "changed after invocation" }));
  f.denied(() => f.report(one.caller, b.report));
  assert.equal(f.report(two.caller, b.report).outcome, "applied");
  assert.equal(f.report(one.caller, a.report).outcome, "applied");
});
