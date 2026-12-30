import assert from "node:assert/strict";
import test from "node:test";
import { reconcileRemote, selectEnvironment, trackRemote } from "agentkernel-scheduler/v2";

const scope = { scope: "run", principal: "editor", project: "site", provider: "review" };
const key = environmentId => ({ environmentId, instance: environmentId + "-1", pairGeneration: 1 });
const host = (id, changes) => ({
  ...key(id), connected: true, heartbeatUntilMs: 101_000,
  tags: ["linux"], capabilities: ["patch"], weight: 1, receivedAt: 100_000,
  resources: { sampledAt: 0, cpuUtilization: 0.2, cpuCount: 8, availableMemoryBytes: 8_000, totalMemoryBytes: 16_000 },
  ...changes,
});
const snapshot = (changes = {}) => ({
  ...scope, nowMs: 100_000, revision: 9, complete: true, permitted: [key("A"), key("B")],
  candidates: [host("A", { alwaysOn: false, weight: 5 }), host("B")], ...changes,
});

test("TC12 changing the load policy can choose only an eligible, paired machine", () => {
  const baseline = snapshot();
  const before = structuredClone(baseline);
  assert.deepEqual(selectEnvironment(scope, baseline), { kind: "selected", revision: 9, target: key("B") });
  assert.deepEqual(baseline, before);
  assert.equal(selectEnvironment(scope, snapshot({ policy: "capacity" })).target.environmentId, "A");
  assert.equal(selectEnvironment(scope, snapshot({ permitted: [key("A")] })).target.environmentId, "A");
  for (const field of ["scope", "principal", "provider", "project"]) {
    assert.equal(selectEnvironment(scope, snapshot({ [field]: "other" })).kind, "denied");
  }
  assert.equal(selectEnvironment(scope, snapshot({ complete: false })).reason, "incomplete");
  for (const field of ["capabilities", "tags"]) {
    const pair = snapshot({ candidates: [host("A"), host("B", { [field]: [] })] });
    assert.equal(selectEnvironment({ ...scope, [field]: host("A")[field] }, pair).target.environmentId, "A");
  }
  assert.throws(() => selectEnvironment(scope, snapshot({ candidates: [host("A"), host("A")] })));
});

test("M12.1 explicit offline, reinstalled, re-paired or revoked targets cannot fall back", () => {
  const request = { ...scope, target: key("B") };
  const named = options => snapshot({ explicit: key("B"), ...options });
  const choose = changes => selectEnvironment(request, named({ candidates: [host("A"), host("B", changes)] }));
  assert.equal(choose({ connected: false }).reason, "offline");
  assert.equal(choose({ heartbeatUntilMs: 100_000 }).reason, "offline");
  assert.equal(choose({ instance: "B-2" }).reason, "pairing");
  assert.equal(choose({ pairGeneration: 2 }).reason, "pairing");
  assert.equal(selectEnvironment(request, named({ permitted: [key("A")] })).reason, "permission");
  assert.equal(selectEnvironment(request, snapshot()).reason, "explicit");
  assert.equal(selectEnvironment(scope, named()).reason, "explicit");
  assert.equal(selectEnvironment(request, named({ complete: false })).target.environmentId, "B");
  assert.equal(selectEnvironment(request, named({ candidates: [host("A")] })).kind, "wait");
});

test("TC12 use the receiver clock and exclude nonnumeric capacity and overflow", () => {
  const sample = host("A").resources;
  const select = (changes, comparableClocks) => selectEnvironment(scope,
    snapshot({ candidates: [host("A", changes)], comparableClocks }));
  assert.equal(select({}).kind, "selected");
  assert.equal(select({ receivedAt: undefined, resources: { ...sample, sampledAt: 100_000 } }).kind, "wait");
  assert.equal(select({ receivedAt: undefined, resources: { ...sample, sampledAt: 100_000 } }, true).kind, "selected");
  for (const bad of [
    { receivedAt: NaN }, { weight: Infinity }, { weight: Number.MAX_VALUE }, { receivedAt: 84_999 },
    { receivedAt: 105_001 }, { resources: null }, { alwaysOn: 1 }, { connected: "yes" },
    ...[{ cpuCount: "10" }, { cpuUtilization: -0.01 }, { cpuUtilization: null }, { totalMemoryBytes: -1 },
      { availableMemoryBytes: 16_001 }, { cpuCount: 0 }, { cpuUtilization: NaN }].map(row => ({ resources: { ...sample, ...row } })),
  ]) assert.equal(select(bad).kind, "wait");
});

const operation = { ...scope, target: key("B"), task: "review", session: "room", attempt: "attempt-1",
  requestId: "caller-op", inputDigest: "a".repeat(64) };
const initial = trackRemote(operation);
const evidence = { key: initial.key, target: operation.target, connectionGeneration: 1, sequence: 1, complete: true };
const authority = { operation, authorized: true, writerFenced: false, retryAuthorized: true, connectionGeneration: 1 };
const running = { ...evidence, kind: "running", remoteTask: "remote-47" };
const dispatch = { status: "failed", workerState: "failed", taskSettledHere: 1 };
const failed = { ...running, kind: "report", dispatch };
const released = { ...authority, writerFenced: true };

test("M12.2 incomplete evidence pins the verified task through missing reads and a reconnect", () => {
  for (const observation of [running, failed]) {
    const pending = reconcileRemote(initial, { ...observation, complete: false }, authority);
    assert.equal(pending.kind, "unknown");
    assert.equal(pending.next.remoteTask, running.remoteTask);
    assert.equal(pending.next.attachedGeneration, undefined);
    const reconnect = { ...authority, connectionGeneration: 2 };
    const completion = { ...failed, connectionGeneration: 2, sequence: 3,
      dispatch: { status: "completed", workerState: "succeeded", taskSettledHere: 1 } };
    const missing = reconcileRemote(pending.next,
      { ...evidence, connectionGeneration: 2, sequence: 2, kind: "missing" }, reconnect);
    assert.equal(missing.kind, "unknown");
    assert.equal(missing.next.remoteTask, running.remoteTask);
    for (const state of [pending.next, structuredClone(missing.next)]) {
      assert.deepEqual(reconcileRemote(state, { ...completion, remoteTask: "other" }, reconnect),
        { kind: "conflict", next: state });
      assert.equal(reconcileRemote(state, completion, reconnect).kind, "complete");
    }
  }
});

test("HT07 a disconnect and a partial list cannot authorize a retry or create a second remote task", () => {
  const first = reconcileRemote(initial, { ...evidence, kind: "missing", complete: false }, released);
  assert.equal(first.kind, "unknown");
  const pending = reconcileRemote(first.next, { ...evidence, sequence: 2, kind: "missing" }, released);
  assert.equal(pending.kind, "unknown");
  const observed = { ...running, sequence: 3 };
  const attached = reconcileRemote(pending.next, observed, authority);
  assert.equal(attached.kind, "reattach");
  assert.equal(attached.next.remoteTask, "remote-47");
  const reopen = structuredClone(attached.next);
  assert.deepEqual(reconcileRemote(reopen, observed, authority), { kind: "duplicate", next: reopen });
  assert.equal(reconcileRemote(reopen, { ...observed, sequence: 4 }, authority).kind, "duplicate");
  assert.equal(reconcileRemote(reopen, { ...observed, remoteTask: "impostor", sequence: 4 }, authority).kind, "conflict");
  const offline = reconcileRemote(reopen, { ...evidence, kind: "missing", sequence: 5 }, released);
  assert.equal(reconcileRemote(offline.next, { ...running, sequence: 6 }, authority).kind, "duplicate");
  const reconnect = { ...authority, connectionGeneration: 2 };
  const again = reconcileRemote(offline.next, { ...observed, sequence: 7, connectionGeneration: 2 }, reconnect);
  assert.equal(again.kind, "reattach");
  assert.equal(reconcileRemote(again.next, { ...running, sequence: 8 }, authority).kind, "late");
});

test("M12.3 and HT17 isolate receipt authority by caller, pairing, operation and attempt", () => {
  for (const field of ["scope", "principal", "provider", "project", "task", "session", "attempt", "requestId", "inputDigest"]) {
    const changed = { ...operation, [field]: field === "inputDigest" ? "b".repeat(64) : "changed" };
    assert.notEqual(trackRemote(changed).key, initial.key);
    assert.equal(reconcileRemote(initial, running, { ...authority, operation: changed }).kind, "denied");
  }
  for (const target of [{ ...key("B"), instance: "B-2" }, { ...key("B"), pairGeneration: 2 }, key("A")]) {
    assert.equal(reconcileRemote(initial, { ...running, target }, authority).kind, "denied");
    assert.equal(reconcileRemote(initial, running, { ...authority, operation: { ...operation, target } }).kind, "denied");
  }
  assert.equal(reconcileRemote(initial, running, { ...authority, authorized: false }).kind, "denied");
  assert.equal(reconcileRemote(initial, running, { ...authority, connectionGeneration: 2 }).kind, "denied");
  assert.equal(reconcileRemote(initial, { ...running, key: "other" }, authority).kind, "denied");
});

test("OR05 local abandonment needs a separate fence and retry approval, late evidence cannot re-issue work", () => {
  const abandoned = { ...failed, dispatch: { status: "dispatched", workerState: "running", taskSettledHere: 2 } };
  assert.equal(reconcileRemote(initial, abandoned, authority).kind, "unknown");
  assert.equal(reconcileRemote(initial, abandoned, { ...released, retryAuthorized: false }).kind, "unknown");
  assert.equal(reconcileRemote(initial, { ...abandoned, complete: false }, released).kind, "unknown");
  const allowed = reconcileRemote(initial, abandoned, released);
  assert.equal(allowed.kind, "retry");
  assert.equal(reconcileRemote(allowed.next, abandoned, released).kind, "duplicate");
  assert.equal(reconcileRemote(allowed.next, { ...abandoned, sequence: 2 }, released).kind, "late");
  assert.equal(reconcileRemote(allowed.next, running, released).kind, "conflict");
  const success = { ...failed, dispatch: { status: "completed", workerState: "succeeded", taskSettledHere: 1 } };
  assert.deepEqual(reconcileRemote(allowed.next, { ...success, sequence: 2 }, authority),
    { kind: "late", next: allowed.next });
  const done = reconcileRemote(initial, success, authority);
  assert.equal(done.kind, "complete");
  assert.equal(reconcileRemote(done.next, { ...failed, sequence: 2 }, released).kind, "late");
  const broken = { ...failed, dispatch: { ...dispatch, status: "circuit_broken", taskSettledHere: 2 } };
  assert.equal(reconcileRemote(initial, broken, released).kind, "circuit_broken");
  assert.throws(() => reconcileRemote(initial, { ...failed, dispatch: { ...dispatch, status: "terminated" } }, released));
});
