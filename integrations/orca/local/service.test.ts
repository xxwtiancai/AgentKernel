import assert from "node:assert/strict";
import { fork } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { it, vi } from "vitest";
import { OrcaRuntimeService } from "./orca-runtime";
import { OrchestrationDb } from "./orchestration/db/orchestration-db";
import { changeMailPolicy } from "./orchestration/db/messages/agentkernel-mail";
import { eraseRpcMethods, isStreamingMethod } from "./rpc/core";
import { ORCHESTRATION_METHODS } from "./rpc/methods/orchestration/orchestration";
import { runsOrchestrationAccessCheck } from "./rpc/methods/orchestration/access/orchestration-method-access";
import { formatOrcaSessionAddress, parseOrcaSessionAddress } from "../../shared/agent-session/identity/orca-session-address";

const sessionId = parseOrcaSessionAddress("orca_session_id:11111111-1111-4111-8111-111111111111")!;
const successor = parseOrcaSessionAddress("orca_session_id:22222222-2222-4222-8222-222222222222")!;
const address = formatOrcaSessionAddress(sessionId);
const caller = { address, terminalHandle: null, paneKey: null, orcaSessionId: sessionId, sessionId,
  workspaceId: "repo_1::wt" };
const mode = process.env.AK_MODE!;
const data = process.env.AK_DATA!;
const seed = data + "/seed.db";
const methods = eraseRpcMethods(ORCHESTRATION_METHODS);
const enabled = ["shadow", "managed", "fifo"].includes(mode);
const select = enabled ? createRequire(process.env.AK_CONSUMER + "/package.json")("agentkernel-scheduler/v2").selectMail : null;

function seedMailbox() {
  const db = new OrchestrationDb(seed);
  try {
    const run = db.runs.createRun({ objective: "check", coordinatorHandle: null, coordinatorPaneKey: null,
      coordinatorOrcaSessionId: sessionId });
    const other = db.runs.createRun({ objective: "separate", coordinatorHandle: null, coordinatorPaneKey: null });
    const message = { runId: run.id, to: "run:" + run.id, from: "term_peer" };
    for (let i = 1; i <= 51; i++) db.messages.insertMessage({ ...message, subject: "ordinary-" + i });
    db.messages.insertMessage({ ...message, subject: "request", type: "question", priority: "high" });
    db.messages.insertMessage({ ...message, subject: "urgent", priority: "urgent" });
    db.messages.insertMessage({ ...message, runId: other.id, to: "run:" + other.id, subject: "other run", priority: "urgent" });
    db.tasks.createTask({ id: "ready", runId: run.id, spec: "separate dispatch" });
  } finally {
    db.close();
  }
}

async function trace(index: number) {
  const path = data + "/" + mode + "-" + index + ".db";
  copyFileSync(seed, path);
  const db = new OrchestrationDb(path);
  const proof = new DatabaseSync(path, { readOnly: true });
  const runtime = new OrcaRuntimeService(null);
  runtime.parts.crew.setOrchestrationDb(db);
  const identity = proof.prepare("SELECT run_id FROM tasks WHERE id='ready'").get();
  assert.ok(identity && typeof identity.run_id === "string");
  const run = identity.run_id;
  const params = { runId: run, consumerGeneration: 1 };
  const handle = "run:" + run;
  const terminal = vi.spyOn(runtime.parts.input, "sendTerminalAgentPrompt");
  const random = vi.spyOn(crypto, "randomBytes");
  syncBuiltinESMExports();
  const metadata = db.db.prepare("SELECT total_changes() AS writes, last_insert_rowid() AS last");
  const prepared = vi.spyOn(db.db, "prepare");
  const crew: string[][] = [];
  const unsubscribe = db.crewChanges.subscribe(change => crew.push([...change].sort()));
  const counts = () => ({ ...metadata.get(), ids: random.mock.calls.filter(([size]) => size === 6).length, crew: crew.length });
  const reads = () => prepared.mock.calls.filter(([sql]) => /^\s*SELECT/i.test(sql)).length;
  const calls: unknown[] = [];
  const output = { receipts: [] as string[][], notifications: [] as string[], ownership: [] as string[],
    calls, host: [] as unknown[], reads: [] as number[], witness: [] as unknown[] };
  const subjects = (state: number) => proof.prepare(
    "SELECT subject FROM messages WHERE to_handle=? AND read=? ORDER BY sequence").all(handle, state).map(m => m.subject);
  const initial = subjects(0);
  const start = process.hrtime.bigint();
  const record = () => {
    output.host.push(counts());
    output.reads.push(reads());
  };
  const policy = {
    version: 1 as const, mode: mode === "shadow" ? "shadow" as const : "managed" as const,
    order: mode === "fifo" ? "fifo" as const : "priority" as const,
    select(snapshot, request) {
      assert.equal(db.db.isTransaction, true);
      assert.equal(snapshot.reader.scope, run);
      assert.equal(snapshot.reader.actor, handle);
      assert.ok(snapshot.entries.every(entry => Object.isFrozen(entry) && !("body" in entry) && !("subject" in entry)));
      const result = select(snapshot, request);
      calls.push([result.reason ?? result.kind, snapshot.entries.length]);
      return result;
    },
  };
  async function invoke(name: string, options: object) {
    const method = methods.find(m => m.name === "orchestration." + name);
    assert.ok(method && !isStreamingMethod(method) && method.params && runsOrchestrationAccessCheck(method));
    const input = method.params.parse({ run, ...options });
    return method.handler(input, { runtime, orchestrationCaller: caller });
  }
  const deliveryState = (id: string) => {
    const row = proof.prepare("SELECT status FROM deliveries WHERE id=?").get(id);
    assert.ok(row && typeof row.status === "string");
    output.ownership.push(row.status);
  };
  let old;
  try {
    if (enabled) changeMailPolicy(db, params, 0, policy);
    record();
    for (const page of [0, 1]) {
      if (page === 1) {
        const result = await invoke("dispatch", { task: "ready", from: address, to: "term_worker", inject: false });
        assert.equal(result.injected, false);
        assert.equal(result.dispatch.creator_orca_session_id, sessionId);
        record();
      }
      const result = await invoke("check", { terminal: address });
      assert.equal(result.deliveryAcknowledged, true);
      const ids = result.messages.map(m => m.id);
      const receipt = proof.prepare("SELECT status, message_ids FROM deliveries WHERE id=?").get(result.deliveryId);
      assert.ok(receipt && receipt.status === "acknowledged" && typeof receipt.message_ids === "string");
      assert.deepEqual(JSON.parse(receipt.message_ids), ids);
      output.receipts.push(result.messages.map(m => m.subject));
      output.witness.push({ delivery: result.deliveryId, ids, taken: subjects(1) });
      record();
    }
    const read = subjects(1);
    const send = (subject: string) => db.messages.insertMessage({ runId: run, from: "term_peer", to: handle, subject });
    send("switch");
    const claim = db.runDeliveries.getOrCreateRunDelivery(params)!;
    deliveryState(claim.delivery.id);
    if (enabled) {
      assert.throws(() => changeMailPolicy(db, params, 0, null));
      assert.throws(() => changeMailPolicy(db, params, 1, { ...policy, version: 2 }));
      changeMailPolicy(db, params, 1, null);
    }
    send("late");
    const replay = db.runDeliveries.getOrCreateRunDelivery(params)!;
    assert.equal(replay.delivery.id, claim.delivery.id);
    output.notifications.push(...replay.messages.map(m => m.subject));
    const ack = () => db.runDeliveries.acknowledgeRunDelivery({
      ...params, deliveryId: claim.delivery.id, taker: { kind: "session", sessionId },
    });
    assert.equal(ack().duplicate, false);
    const duplicate = ack().duplicate;
    deliveryState(claim.delivery.id);
    const rollback = new Error("injected rejection");
    const outstanding = () => proof.prepare("SELECT count(*) AS n FROM deliveries").get()!.n;
    const before = outstanding();
    assert.throws(() => db.runDeliveries.takeRunDelivery({ ...params, taker: { kind: "shell" },
      recordTaken() {
        if (enabled) assert.throws(() => changeMailPolicy(db, params, 2, policy));
        throw rollback;
      },
    }), error => error === rollback);
    assert.equal(outstanding(), before);
    assert.deepEqual(subjects(0), ["late"]);
    record();
    old = fork(data + "/stale-reader.mjs", [path, run, "1"], { execArgv: [], timeout: 20000 });
    const exit = once(old, "exit");
    const [held] = await Promise.race([once(old, "message"), exit]);
    assert.equal(held.subject, "late");
    assert.ok(old.pid && old.kill("SIGSTOP"));
    const stopped = () => /^State:\s+T/m.test(readFileSync("/proc/" + old.pid + "/status", "utf8"));
    for (let i = 0; i < 200 && !stopped(); i++) await delay(5);
    const oldStopped = stopped();
    assert.equal(oldStopped, true);
    const next = db.runBindings.bindRun({ runId: run, coordinatorHandle: null, coordinatorPaneKey: null,
      coordinatorOrcaSessionId: successor })!;
    const generation = next.consumer_generation;
    assert.equal(generation, 2);
    deliveryState(held.delivery);
    const updated = { ...params, consumerGeneration: generation };
    if (enabled) changeMailPolicy(db, updated, 2, policy);
    const live = db.runDeliveries.getOrCreateRunDelivery(updated)!;
    assert.notEqual(live.delivery.id, held.delivery);
    const answer = Promise.race([once(old, "message"), exit]);
    const pid = old.pid;
    assert.ok(old.kill("SIGCONT"));
    old.send("resume");
    const [{ rejected }] = await answer;
    assert.deepEqual(await exit, [0, null]);
    output.notifications.push(...live.messages.map(m => m.subject));
    const final = db.runDeliveries.acknowledgeRunDelivery({
      ...updated, deliveryId: live.delivery.id, taker: { kind: "session", sessionId: successor },
    });
    assert.equal(final.duplicate, false);
    deliveryState(live.delivery.id);
    assert.deepEqual(subjects(0), []);
    if (enabled) changeMailPolicy(db, updated, 3, null);
    const priorCalls = calls.length;
    send("ordinary after disable");
    db.messages.insertMessage({ runId: run, from: "term_peer", to: handle, subject: "urgent after disable", priority: "urgent" });
    const restored = [];
    for (let n = 0; n < 2; n++) {
      const next = db.runDeliveries.getOrCreateRunDelivery({ ...updated, limit: 1 })!;
      restored.push(...next.messages.map(m => m.subject));
      db.runDeliveries.acknowledgeRunDelivery({ ...updated, deliveryId: next.delivery.id,
        taker: { kind: "session", sessionId: successor } });
    }
    assert.equal(calls.length, priorCalls);
    record();
    const pending = proof.prepare("SELECT subject FROM messages WHERE read=0 ORDER BY sequence").all().map(m => m.subject);
    const dispatch = proof.prepare("SELECT task_id, assignee_handle FROM dispatch_contexts ORDER BY rowid")
      .all().map(d => [d.task_id, d.assignee_handle]);
    return { ...output, elapsedNs: Number(process.hrtime.bigint() - start), initial, read, generation, dispatch, pending, restored,
      oldStopped, pid, rejected, replayed: replay.replayed, duplicate, rolledBack: true, terminalCalls: terminal.mock.calls.length };
  } finally {
    if (old && old.exitCode === null && old.signalCode === null) old.kill("SIGKILL");
    unsubscribe();
    prepared.mockRestore();
    random.mockRestore();
    syncBuiltinESMExports();
    terminal.mockRestore();
    proof.close();
    db.close();
  }
}

it("OR08, F12, F13 and F14 at the actual Run mailbox", async () => {
  if (mode === "native") seedMailbox();
  const rows = [];
  for (let repetition = 0; repetition < 3; repetition++) rows.push(await trace(repetition));
  writeFileSync(process.env.AK_OUT + "/" + mode + ".json", JSON.stringify(rows) + "\n", { flag: "wx" });
}, 240000);
