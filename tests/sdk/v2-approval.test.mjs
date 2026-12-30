import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDomain, createRoster, decide, decodeEvent, updateRoster } from "agentkernel-scheduler/v2";

const scope = "workspace";
const host = "@host";
const caps = { routes: [], lookup: true, dedup: true, cancel: true };
const allow = { kind: "allow", id: "publish", untilMs: 90 };
const deny = { kind: "deny", id: "publish" };
const withdraw = { kind: "withdraw", id: "publish" };
const expire = { kind: "expire", id: "publish" };
const approval = command => ({ kind: "approval", command });
const event = (id, actor, fact) => ({ schema: 2, scope, id, actor, fact });

function fixture(store) {
  let state = createDomain(scope);
  let roster = createRoster(scope);
  let serial = 0;
  function membership(op) {
    roster = updateRoster(roster, op, { admin: true, scope, revision: roster.revision, nowMs: 1 });
  }
  function enroll(id, kind, action, generation = 1) {
    membership({ kind: "join", member: {
      id, role: id, kind, visibility: "managed", generation, instance: id + generation,
      permissions: ["worker", "other"].map(target => ({ target, action, generation: 1 })),
    } });
  }
  enroll("worker", "session", "report");
  enroll("other", "session", "report");
  enroll("lead", "member", "delegate");
  enroll("reviewer", "user", "answer");
  enroll("peer", "user", "answer");
  enroll("assistant", "session", "answer");
  function facts(principal) {
    const members = roster.members.filter(m => m.leftAtRevision === undefined);
    const caller = members.find(m => m.id === principal);
    return { mode: "L2", namespace: "device", principal, authorized: true, nowMs: 10, capacity: 2,
      generation: 1, policy: "restricted", roster, instance: caller?.instance ?? host,
      memberGeneration: caller?.generation, targets: Object.fromEntries(members.map(m => [
        m.id, { state: "idle", instance: m.instance, caps },
      ])) };
  }
  const read = () => store ? store.read() : state;
  function apply(input, authority) {
    const before = structuredClone(read());
    const decision = store ? store.apply(input, authority) : decide(state, input, authority);
    if (!store) assert.deepEqual(state, before);
    state = decision.next;
    if (input.fact.kind === "approval") {
      assert.deepEqual(decision.actions, []);
      if (decision.outcome !== "applied") assert.deepEqual(read(), before);
    }
    return decision;
  }
  const send = (actor, fact) => apply(event("event-" + ++serial, actor, fact), facts(actor));
  function launch(task, to) {
    send("lead", { kind: "submit", task, lane: task, version: "v1", to, input: "Review", after: [] });
    const [start] = send(host, { kind: "tick" }).actions;
    if (store) assert.equal(store.claim(start.id, facts(host)).state, "inflight");
    send(host, { kind: "receipt", action: start.id, evidence: "accepted", session: "same-session" });
    return start.intent;
  }
  const { attempt, grant } = launch("job", "worker");
  const call = { task: "job", version: "v1", attempt, grant, invocation: "run-1",
    target: "repository-1", resource: "artifact-23", action: "publish", paramsDigest: "digest-1" };
  const request = { kind: "request", id: "publish", call, to: "reviewer", requested: "permanent", untilMs: 100 };
  const consume = { kind: "consume", id: "publish", call };
  function authorize(actor, command, overrides = {}) {
    const context = { ...facts(actor), ...overrides };
    const proof = {
      scope, principal: actor, instance: context.instance, generation: context.generation,
      memberGeneration: context.memberGeneration, policy: context.policy, namespace: context.namespace,
      source: actor === host ? "host" : actor === "worker" ? "worker" : "human",
      command, request: command.kind === "request" ? command : request,
      basis: "host-policy-record", allowed: true, validUntilMs: 1000,
    };
    return { ...context, approval: structuredClone(proof) };
  }
  function tryCommand(actor, command, authority = authorize(actor, command), id = "op-" + ++serial) {
    return apply(event(id, actor, approval(command)), authority).outcome;
  }
  return { read, send, facts, authorize, request, consume, tryCommand, launch,
    reopen(next) { store = next; },
    replaceReviewer() {
      membership({ kind: "leave", id: "reviewer" });
      enroll("reviewer", "user", "answer", 2);
    } };
}

test("M06.2 permanent requests receive only the effective one-shot grant, including after handoff", () => {
  const f = fixture();
  assert.equal(f.tryCommand("worker", f.request), "applied");
  const other = f.launch("another", "other");
  assert.equal(f.send("other", { kind: "report", attempt: other.attempt, grant: other.grant,
    outcome: "succeeded", result: "independent" }).outcome, "applied");
  assert.equal(f.send("lead", { kind: "handoff", task: "job", epoch: 0, to: "peer" }).outcome, "applied");
  assert.throws(() => f.tryCommand("peer", allow));
  const authority = f.authorize("reviewer", allow);
  authority.approval.validUntilMs = 80;
  assert.equal(f.tryCommand("reviewer", allow, authority, "answer"), "applied");
  const item = f.read().approvals[0];
  assert.equal(item.request.requested, "permanent");
  assert.equal(item.status, "allowed");
  assert.deepEqual(item.effective, { duration: "once", untilMs: 80 });
  assert.equal(item.decision.actor, "reviewer");
  assert.equal(item.decision.basis, "host-policy-record");
  assert.equal(f.tryCommand("reviewer", allow, authority, "answer"), "duplicate");
  assert.equal(f.tryCommand("reviewer", deny), "conflict");
  assert.equal(f.tryCommand("worker", f.consume, undefined, "attempt"), "applied");
  assert.equal(f.tryCommand("worker", f.consume, undefined, "attempt"), "duplicate");
  assert.equal(f.tryCommand("worker", f.consume), "stale");
  assert.equal(f.read().approvals[0].status, "consumed");
  assert.equal(f.read().graph.tasks[0].status, "active");
});

test("M17.5 human decisions require a live independent proof before command replay", () => {
  const f = fixture();
  assert.throws(() => f.tryCommand("worker", f.request, f.facts("worker")));
  assert.throws(() => f.tryCommand("worker", { ...f.request, to: "assistant" }));
  assert.throws(() => f.tryCommand("worker", { ...f.request, to: "worker" }));
  f.tryCommand("worker", f.request);
  assert.throws(() => f.tryCommand("assistant", allow));
  const good = f.authorize("reviewer", allow);
  for (const change of [
    { source: "automation" }, { allowed: false }, { instance: "old" }, { scope: "elsewhere" },
    { principal: "worker" }, { memberGeneration: 0 }, { generation: 0 }, { validUntilMs: 10 },
    { policy: "advisory" }, { namespace: "agent" }, { basis: "" }, { command: deny },
    { request: { ...f.request, requested: "once" } },
  ]) {
    assert.throws(() => f.tryCommand("reviewer", allow, { ...good, approval: { ...good.approval, ...change } }));
  }
  assert.equal(f.tryCommand("reviewer", allow, good, "human"), "applied");
  good.approval.allowed = false;
  assert.throws(() => f.tryCommand("reviewer", allow, good, "human"));
  f.replaceReviewer();
  assert.throws(() => f.tryCommand("reviewer", allow, undefined, "human"));
  assert.throws(() => f.tryCommand("worker", f.consume));
  assert.equal(f.read().approvals[0].status, "allowed");
});

test("M06.5 the live call must match every authorized field at consumption", () => {
  const f = fixture();
  f.tryCommand("worker", f.request);
  assert.equal(f.tryCommand("worker", { ...f.request, id: "alias" }), "conflict");
  assert.equal(f.tryCommand("worker", f.consume), "stale");
  f.tryCommand("reviewer", allow);
  for (const key of Object.keys(f.consume.call)) {
    const changed = { ...f.consume, call: { ...f.consume.call, [key]: "replacement" } };
    assert.throws(() => f.tryCommand("worker", changed));
  }
  for (const extra of [{ authorized: false }, { policy: "replacement" }, { instance: "old" },
    { targets: {} }, { roster: undefined }]) {
    assert.throws(() => f.tryCommand("worker", f.consume, f.authorize("worker", f.consume, extra)));
  }
  const denied = f.authorize("worker", f.consume);
  denied.approval.allowed = false;
  assert.throws(() => f.tryCommand("worker", f.consume, denied));
  assert.equal(f.tryCommand("worker", f.consume, undefined, "use"), "applied");
  assert.throws(() => f.tryCommand("worker", f.consume, denied, "use"));
  assert.throws(() => decodeEvent(event("forged", "reviewer", approval({ ...allow, source: "human" }))));
  assert.throws(() => decodeEvent(event("forged", "worker", approval({ ...f.consume, allowed: true }))));
});

test("M06.2 denial, withdrawal, stop and explicit expiry cannot be converted into approval", () => {
  for (const [actor, command, status] of [
    ["reviewer", deny, "denied"], ["worker", withdraw, "withdrawn"], [host, expire, "expired"],
  ]) {
    const f = fixture();
    f.tryCommand("worker", f.request);
    if (status !== "denied") f.tryCommand("reviewer", allow);
    if (status === "expired") assert.equal(f.tryCommand(host, expire), "stale");
    const auth = f.authorize(actor, command, { nowMs: status === "expired" ? 90 : 12 });
    assert.equal(f.tryCommand(actor, command, auth), "applied");
    assert.equal(f.read().approvals[0].status, status);
    assert.equal(f.tryCommand("worker", f.consume, f.authorize("worker", f.consume, { nowMs: 95 })), "stale");
  }
  const f = fixture();
  f.tryCommand("worker", f.request);
  f.tryCommand("reviewer", allow);
  f.send("lead", { kind: "stop", task: "job", epoch: 0 });
  assert.throws(() => f.tryCommand("worker", f.consume));
});

test("M06.5 the earliest deadline is exclusive even before the expiry sweep runs", () => {
  const f = fixture();
  f.tryCommand("worker", f.request);
  const decision = f.authorize("reviewer", allow);
  decision.approval.validUntilMs = 80;
  f.tryCommand("reviewer", allow, decision);
  const atDeadline = f.authorize("worker", f.consume, { nowMs: 80 });
  assert.equal(f.tryCommand("worker", f.consume, atDeadline), "stale");
  assert.equal(f.tryCommand(host, expire, f.authorize(host, expire, { nowMs: 80 })), "applied");
  assert.equal(f.read().approvals[0].status, "expired");
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("F01 two SQLite processes can attempt the approved effect only once after restart", { timeout: 20000 }, async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const dir = mkdtempSync(join(tmpdir(), "ak-approval-"));
    const file = join(dir, "main.db"), effects = join(dir, "effects");
    let store = openStore(file, scope);
    const writers = [];
    t.after(() => {
      for (const child of writers) if (child.exitCode === null && child.signalCode === null) child.kill();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const f = fixture(store);
    f.tryCommand("worker", f.request);
    store.close();
    store = openStore(file, scope);
    f.reopen(store);
    assert.equal(store.read().approvals[0].status, "pending");
    f.tryCommand("reviewer", allow);
    const authority = f.authorize("worker", f.consume);
    const ids = ["delivery-a", "delivery-b"];
    const exits = [];
    const opened = ids.map(id => {
      const child = fork(new URL("./v2-approval-child.mjs", import.meta.url));
      writers.push(child);
      const exit = once(child, "exit");
      exits.push(exit);
      const ready = Promise.race([once(child, "message").then(([msg]) => msg),
        exit.then(() => { throw new Error("Child exited before opening its store"); })]);
      child.send({ file, effects, authority, event: event(id, "worker", approval(f.consume)) });
      return ready;
    });
    assert.deepEqual(await Promise.all(opened), ["allowed", "allowed"]);
    const outcomes = writers.map(child => once(child, "message").then(([msg]) => msg));
    for (const child of writers) child.send("consume");
    assert.deepEqual((await Promise.all(outcomes)).sort(), ["applied", "stale"]);
    assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
    store.close();
    store = openStore(file, scope);
    f.reopen(store);
    const item = store.read().approvals[0];
    assert.equal(item.status, "consumed");
    const writes = readFileSync(effects, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(writes, [{ event: item.use.event, invocation: "run-1" }]);
    assert.ok(ids.includes(item.use.event));
    assert.equal(f.tryCommand("worker", f.consume, authority, item.use.event), "duplicate");
    assert.equal(f.tryCommand("worker", f.consume), "stale");
  });
}
