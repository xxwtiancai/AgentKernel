import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createProcessSession } from "agentkernel-scheduler/process";
import { openFlows, runFlowPreflight } from "agentkernel-scheduler/sqlite";
import { createTeam, session } from "agentkernel-scheduler/v2";

const script = fileURLToPath(new URL("./flow-runner-worker.mjs", import.meta.url));
const definition = {
  id: "orders", version: "1", initial: "check",
  states: {
    check: { id: "check", worker: "checker",
      on: { passed: { next: "invoice" }, "*": { next: "invoice" } },
      onSkipped: { terminal: "done", reason: "skipped_precheck" },
      onError: { terminal: "failed", reason: "dispatch_failed" },
      onTimeout: { terminal: "failed", reason: "wrong_timeout" } },
    invoice: { id: "invoice", worker: "issuer", on: { issued: { terminal: "done" } } },
  },
};
const checker = { principal: "checker", instance: "worker-3", generation: 2, authorized: true };

function fixture(t, mode, { limit = 80, guard, command = {}, approval } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "flow-preflight-"));
  const file = join(cwd, "orders.db"), seen = join(cwd, "seen.jsonl");
  writeFileSync(join(cwd, "orders.txt"), "27\n35\n");
  const stores = [];
  function open() {
    const db = new DatabaseSync(file);
    stores.push(db);
    return openFlows(db, "store", guard);
  }
  const flows = open();
  const launch = (id, operation, config) => createProcessSession({
    id, command: process.execPath, args: [script, operation], cwd, timeoutMs: 12_000, ...config,
  });
  const probe = launch("checker", mode, command);
  const issuer = launch("issuer", "invoice");
  const team = createTeam({ agents: { issue: session(issuer) } });
  t.after(async () => {
    await team.close();
    await Promise.all([probe.close(), issuer.close()]);
    for (const db of stores) db.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const spec = structuredClone(definition);
  if (approval) spec.states.check.approval = true;
  flows.define(spec);
  flows.start({ id: "scheduled", workflow: "orders", version: "1", input: { limit, multiplier: 4 } });
  const [step] = flows.read("scheduled").pending;
  const run = (extra = {}) => runFlowPreflight(flows, step, {
    current: () => checker, command: probe, outerTimeoutMs: 8_000, ...extra,
  });
  async function dispatch() {
    const reopened = open();
    const ready = reopened.read("scheduled");
    if (!ready.pending.length) return;
    assert.equal(ready.pending.length, 1);
    const actor = { ...checker, principal: "issuer" };
    const ticket = reopened.claim(ready.pending[0], actor);
    assert.equal(ticket.step.state, "invoice");
    const task = await team.delegate({ to: "issue", key: ticket.key, input: ready.input, retries: 2 });
    const value = await task.result();
    assert.equal(team.inspect(task.id).attempts.length, 1);
    reopened.complete(ticket, { ending: { outcome: "issued" }, output: value }, actor);
    return value;
  }
  const events = () => existsSync(seen) ? readFileSync(seen, "utf8").trim().split("\n").map(JSON.parse) : [];
  return { run, flows, probe, step, dispatch, open, events };
}

test("M13.4 one fresh preflight opens exactly one real invoice after reopening", async t => {
  const { run, step, flows, open, events, dispatch } = fixture(t, "check");
  const pending = run();
  assert.deepEqual(await run(), { status: "unavailable" });
  const result = await pending;
  assert.equal(result.status, "passed");
  assert.deepEqual(result.ticket.step, step);
  assert.equal(result.receipt.pid, events()[0].pid);
  assert.equal(result.ticket.key, events()[0].binding.grant);
  assert.deepEqual(flows.read("scheduled").outputs.check.check, { passed: true });
  assert.equal(await dispatch(), 248);
  assert.equal(await dispatch(), undefined);
  assert.deepEqual(await run(), { status: "unavailable" });
  assert.deepEqual(events().map(x => x.event), ["started", "issued"]);
  assert.equal(open().read("scheduled").outputs.invoice.invoice, 248);
});

for (const [mode, code] of [["check", 1], ["nonzero", 3]]) {
  test("M13.4 preflight exit " + code + " skips the model even with a wildcard route", async t => {
    const { run, open, dispatch, events } = fixture(t, mode, { limit: 5 });
    const result = await run();
    assert.equal(result.status, "skipped_precheck");
    assert.equal(result.receipt.exit.code, code);
    assert.equal(await dispatch(), undefined);
    const recovered = open().read("scheduled");
    assert.equal(recovered.status, "done");
    assert.equal(recovered.reason, "skipped_precheck");
    assert.deepEqual(recovered.outputs, {});
    assert.deepEqual(events().map(x => x.event), ["started"]);
  });
}

for (const outer of [true, false]) {
  test("M13.4 " + (outer ? "supervisor deadline fails dispatch" : "command timeout skips") +
    " even when the stopped child returns a late pass", async t => {
    const { run, events, dispatch, open } = fixture(t, "late", { command: { timeoutMs: outer ? 9000 : 2500 } });
    const result = await run({ outerTimeoutMs: outer ? 2500 : 9000 });
    const expected = outer ? "dispatch_failed" : "skipped_precheck";
    assert.equal(result.status, expected);
    assert.equal(result.receipt.reason, outer ? "cancel" : "timeout");
    assert.equal(result.receipt.exit.code, 0);
    assert.equal(result.receipt.pid, events()[0].pid);
    assert.deepEqual(events().map(x => x.event), ["started", "stop"]);
    assert.equal(await dispatch(), undefined);
    const restored = open().read("scheduled");
    assert.equal(restored.status, outer ? "failed" : "done");
    assert.equal(restored.reason, expected);
    assert.deepEqual(restored.outputs, {});
    assert.deepEqual(await run(), { status: "unavailable" });
  });
}

for (const mode of ["lost", "ignore"]) {
  test("M13.4 " + mode + " holds the original ticket without publishing or retrying", async t => {
    const { run, probe, step, events, open, dispatch } = fixture(t, mode, { command: { graceMs: 1500 } });
    const result = await run({ outerTimeoutMs: 2500, stopWaitMs: 40 });
    assert.equal(result.status, "unknown");
    if (mode === "ignore") {
      assert.equal(result.receipt.exit, null);
      await probe.close();
      assert.equal(probe.inspect(result.ticket.key).exit.signal, "SIGKILL");
    } else assert.equal(result.receipt.exit.code, 0);
    const restored = open();
    assert.deepEqual(restored.lookup(step, checker), result.ticket);
    assert.deepEqual(restored.read("scheduled").inflight, [step]);
    assert.equal(restored.reconcile(result.ticket, "unknown", checker), "held");
    assert.deepEqual(await run(), { status: "unavailable" });
    assert.equal(await dispatch(), undefined);
    assert.deepEqual(events().filter(x => x.event !== "stop").map(x => x.event), ["started"]);
  });
}

test("M13.4 a machine check cannot claim an approval even if the caller returns a human identity", async t => {
  const { run, flows, events } = fixture(t, "check", { approval: true });
  await assert.rejects(run({ current: () => ({ ...checker, human: true }) }));
  assert.equal(flows.read("scheduled").pending.length, 1);
  assert.deepEqual(events(), []);
});

test("M13.4 an unavailable executable fails dispatch before any child starts", async t => {
  const { run, events, open, dispatch } = fixture(t, "check", { command: { command: join(script, "missing") } });
  const result = await run();
  assert.equal(result.status, "dispatch_failed");
  assert.equal(result.receipt.pid, null);
  assert.equal(open().read("scheduled").reason, "dispatch_failed");
  assert.equal(await dispatch(), undefined);
  assert.deepEqual(events(), []);
});

test("M13.4 an expired preflight cannot launch when the event loop resumes before the timer fires", async t => {
  const { run, events, open, dispatch } = fixture(t, "check");
  const pending = run({ outerTimeoutMs: 250 });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  const result = await pending;
  assert.equal(result.status, "dispatch_failed");
  assert.equal(result.receipt.reason, "launch_deadline");
  assert.equal(result.receipt.pid, null);
  assert.equal(result.receipt.exit, null);
  assert.equal(open().read("scheduled").reason, "dispatch_failed");
  assert.equal(await dispatch(), undefined);
  assert.deepEqual(events(), []);
});

test("M13.4 protected workflow commits the claim before launch and the outcome before handoff", async t => {
  let minimum = { generation: 1, revision: 0 };
  const { run, open, events } = fixture(t, "check", { guard: { authority: () => minimum } });
  const positions = [];
  const result = await run({ protect(position) {
    positions.push({ position, launches: events().length });
    minimum = position;
    return true;
  } });
  assert.equal(result.status, "passed");
  assert.deepEqual(positions.map(row => row.launches), [0, 1]);
  assert.ok(positions[0].position.revision < positions[1].position.revision);
  assert.deepEqual(open().watermark(), minimum);
});

test("M13.4 the committed position must be protected before a command can start", async t => {
  let minimum = { generation: 1, revision: 0 };
  const { run, events, flows, step } = fixture(t, "check", { guard: { authority: () => minimum } });
  for (const extra of [{}, { outerTimeoutMs: 0 }, { stopWaitMs: -1 }]) {
    await assert.rejects(run(extra));
    assert.deepEqual(flows.read("scheduled").pending, [step]);
  }
  await assert.rejects(run({ protect(position) {
    minimum = position;
    throw new Error("no independent confirmation");
  } }));
  assert.ok(flows.lookup(step, checker));
  assert.deepEqual(events(), []);
});

test("M13.4 revocation before publication leaves the observed result uncommitted", async t => {
  const { run, probe, events, step, open } = fixture(t, "check");
  let allowed = true;
  const work = run({ current: () => ({ ...checker, authorized: allowed }) });
  allowed = false;
  await assert.rejects(work);
  const reopened = open();
  const ticket = reopened.lookup(step, checker);
  assert.equal(events().length, 1);
  assert.equal(probe.inspect(ticket.key).status, "succeeded");
  assert.deepEqual(reopened.read("scheduled").inflight, [step]);
});
