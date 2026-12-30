import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

const [, , mode, database] = process.argv;
const active = ["claim", "both", "stale"].includes(mode);
const mailActive = ["mail", "both"].includes(mode);
const original = ["native", "reference"].includes(mode);
const require = createRequire(import.meta.url);
const { OrchestrationDb, changeClaimPolicy, changeMailPolicy, openRemoteRunLink,
  getRemotePlacement, reserveRemotePlacement, markRemotePlacementNeverSent } =
  require("./" + (original ? mode : "candidate") + ".cjs");
const sdk = active || mailActive || mode === "shadow" ? require("agentkernel-scheduler/v2") : null;
const actor = "11111111-1111-4111-8111-111111111111";
const successor = "22222222-2222-4222-8222-222222222222";
const creator = { kind: "session", orcaSessionId: actor };
const seed = "data/seed.db";
const local = (db, taskId, extra = {}) => db.workerStarts.createStartingWorkerDispatch({
  taskId, creator, startOptions: {}, maxDepth: 3, ...extra,
});
const remote = (db, link, taskId) => reserveRemotePlacement(db, { link, taskId, creator, requestKey: "key-" + taskId });
const runFor = db => db.tasks.getTask("local").run_id;
const binding = db => ({ runId: runFor(db), actor, generation: 1 });
function refusal(action) {
  try {
    action();
  } catch (error) {
    if (!["consumer_fenced", "task_not_startable"].includes(error.code)) throw error;
    return error.code;
  }
  return null;
}

function createSeed() {
  const db = new OrchestrationDb(seed);
  try {
    const { id: runId } = db.runs.createRun({ objective: "switch", coordinatorHandle: null,
      coordinatorPaneKey: null, coordinatorOrcaSessionId: actor });
    const other = db.runs.createRun({ objective: "native", coordinatorHandle: null, coordinatorPaneKey: null });
    db.tasks.createTask({ id: "other", runId: other.id, spec: "other" });
    for (const id of ["prepare", "local", "remote", "rollback", "next", "early", "far"]) {
      const deps = ["remote", "early", "far"].includes(id) ? ["prepare"] : [];
      db.tasks.createTask({ id, runId, spec: id, deps });
    }
    db.decisionGates.createGate({ taskId: "local", question: "Continue?" });
    openRemoteRunLink(db, runId, { environmentId: "env-1", name: "worker-box",
      peerFingerprint: "peer-fp", homePeerFingerprint: "home-fp", pairingRevision: 1 });
  } finally {
    db.close();
  }
}

function linkFor(db, runId) {
  const row = db.db.prepare("SELECT conversation_id FROM remote_run_links WHERE run_id=?").get(runId);
  return { run_id: runId, conversation_id: row.conversation_id };
}

function install(db, decisions) {
  const owner = binding(db);
  const policy = {
    version: 1, mode: mode === "shadow" ? "shadow" : "managed",
    decide(input) {
      assert.ok(db.db.isTransaction && Object.isFrozen(input) && Object.isFrozen(input.holds));
      assert.equal(input.kind, "readiness");
      assert.ok(input.gates.every(g => Object.isFrozen(g) && !("question" in g)));
      assert.ok(input.dependencies.every(d => Object.isFrozen(d) && !("spec" in d)));
      const { kind } = sdk.decidePart(input);
      decisions.push({ task: input.task, deps: input.dependencies.length, gates: input.gates.length, kind });
      return { kind };
    },
  };
  if (active || mode === "shadow") changeClaimPolicy(db, owner, 0, policy);
  return { owner, policy };
}

function attachWorker(db, file, dispatchId, generation) {
  db.workerAuthority.prepareStartingWorkerAuthority({
    dispatchId, handle: "term_next", paneKey: "tab_next:leaf_next", processIncarnation: "worker:" + process.pid,
    worktreeId: "wt_next", effects: [], setupState: "ready", terminalOwnership: "created",
  });
  appendFileSync(file + ".effects", JSON.stringify({ task: "next", dispatch: dispatchId, generation }) + "\n",
    { flush: true, mode: 0o600 });
}

async function oldReader() {
  const db = new OrchestrationDb(database);
  try {
    const { owner } = install(db, []);
    const link = linkFor(db, owner.runId);
    const { dispatch } = local(db, "next");
    const { sendAttempt } = remote(db, link, "far");
    const resume = once(process, "message");
    process.send({ pid: process.pid, generation: owner.generation, dispatch: dispatch.id, sendAttempt });
    await resume;
    const attempts = [() => attachWorker(db, database, dispatch.id, owner.generation),
      () => local(db, "rollback"), () => remote(db, link, "early"),
      () => remote(db, link, "far"), () => changeClaimPolicy(db, owner, 1, null)];
    const report = once(process, "message");
    process.send({ rejected: attempts.map(refusal) });
    const [order] = await report;
    const negative = markRemotePlacementNeverSent(db, "far", "key-far", sendAttempt);
    const late = order.map(outcome => db.workerReports.settleWorkerReport({
      taskId: "next", dispatchId: dispatch.id, outcome, result: "late-" + outcome,
    }).code);
    process.send({ late, negative, order });
  } finally {
    db.close();
    process.disconnect();
  }
}

function failedRollback(db, proof, owner, nextCreator) {
  const original = db.runs.getRunRaw;
  const fault = Object.assign(new Error("Injected Run authority read failure"), { code: "SQLITE_IOERR" });
  let code;
  try {
    db.runs.getRunRaw = () => { throw fault; };
    changeClaimPolicy(db, owner, 3, null);
  } catch (error) {
    assert.equal(error, fault);
    code = error.code;
  } finally {
    db.runs.getRunRaw = original;
  }
  const refused = refusal(() => local(db, "rollback", { creator: nextCreator }));
  const { status } = proof.prepare("SELECT status FROM tasks WHERE id='rollback'").get();
  assert.equal(proof.prepare("SELECT count(*) n FROM dispatch_contexts WHERE task_id='rollback'").get().n, 0);
  return [code, refused, status];
}

async function handover(db, file, proof, owner, policy, index) {
  const nextCreator = { kind: "session", orcaSessionId: successor };
  assert.equal(changeClaimPolicy(db, owner, 2, policy), 3);
  const switchFailure = failedRollback(db, proof, owner, nextCreator);
  const custody = () => proof.prepare(`SELECT t.origin_dispatch_id, t.owner_dispatch_id, t.terminal_handle,
      d.creator_orca_session_id FROM worker_terminal_resources t
      JOIN dispatch_contexts d ON t.owner_dispatch_id=d.id WHERE d.task_id='next'`)
    .all().map(r => [r.origin_dispatch_id, r.owner_dispatch_id, r.terminal_handle, r.creator_orca_session_id]);
  const snapshot = () => {
    const rows = proof.prepare(`SELECT r.consumer_generation, r.coordinator_orca_session_id, d.id, d.status, w.state,
        d.assignee_handle, p.send_attempt
      FROM runs r JOIN dispatch_contexts d ON d.run_id = r.id
      JOIN worker_dispatches w ON w.dispatch_id = d.id JOIN remote_placements p ON p.run_id = r.id
      WHERE d.task_id = 'next' AND d.status IN ('pending','dispatched') AND p.task_id = 'far'`).all();
    assert.equal(rows.length, 1);
    const row = rows[0];
    return [row.consumer_generation, row.coordinator_orca_session_id, row.id, row.status,
      row.state, row.assignee_handle, row.send_attempt];
  };
  const old = fork(fileURLToPath(import.meta.url), ["stale", file], { execArgv: [], timeout: 20000 });
  const exit = once(old, "exit");
  try {
    const [contact] = await Promise.race([once(old, "message"), exit]);
    const claimed = snapshot();
    const oldDispatch = claimed[2];
    assert.deepEqual(contact, { pid: old.pid, generation: 1, dispatch: oldDispatch, sendAttempt: 1 });
    assert.deepEqual(claimed, [1, actor, oldDispatch, "pending", "starting", null, 1]);
    assert.ok(old.kill("SIGSTOP"));
    const stopped = () => /^State:\s+T/m.test(readFileSync("/proc/" + old.pid + "/status", "utf8"));
    for (let i = 0; i < 200 && !stopped(); i++) await delay(5);
    assert.ok(stopped());
    const run = db.runBindings.bindRun({ runId: owner.runId, coordinatorHandle: null,
      coordinatorPaneKey: null, coordinatorOrcaSessionId: successor });
    assert.equal(run.consumer_generation, 2);
    const next = { ...owner, generation: 2, actor: successor };
    assert.equal(refusal(() => changeClaimPolicy(db, owner, 3, null)), "consumer_fenced");
    assert.equal(changeClaimPolicy(db, next, 3, policy), 4);
    assert.equal(refusal(() => local(db, "next")), "consumer_fenced");
    const heldCode = refusal(() => local(db, "next", { creator: nextCreator }));
    assert.equal(heldCode, "task_not_startable");
    const paused = [old.pid, contact.generation, run.consumer_generation, heldCode];
    const resent = reserveRemotePlacement(db, { taskId: "far", requestKey: "key-far",
      link: linkFor(db, owner.runId), creator: nextCreator });
    assert.equal(resent.sendAttempt, 2);
    assert.ok(stopped());
    const answer = Promise.race([once(old, "message"), exit]);
    assert.ok(old.kill("SIGCONT"));
    old.send("resume");
    const [{ rejected }] = await answer;
    assert.deepEqual(rejected, Array(5).fill("consumer_fenced"));
    const frozen = snapshot();
    assert.deepEqual(frozen, [2, successor, oldDispatch, "pending", "starting", null, 2]);
    assert.deepEqual(custody(), []);
    assert.equal(existsSync(file + ".effects"), false);
    assert.equal(getRemotePlacement(db, "early"), undefined);
    db.workerDispatches.failWorkerStart(oldDispatch, "agent_readiness", "consumer_fenced");
    const started = local(db, "next", { creator: nextCreator, retryOf: oldDispatch });
    assert.equal(started.dispatch.creator_orca_session_id, successor);
    const dispatch = started.dispatch.id;
    attachWorker(db, file, dispatch, run.consumer_generation);
    db.workerDispatches.markWorkerDispatchReady(dispatch);
    const replacement = snapshot();
    const endpoint = custody();
    assert.deepEqual(endpoint, [[dispatch, dispatch, "term_next", successor]]);
    const reports = Promise.race([once(old, "message"), exit]);
    const successFirst = (index + Number(mode === "both")) % 2;
    old.send(successFirst ? ["succeeded", "failed"] : ["failed", "succeeded"]);
    const [{ late, order, negative }] = await reports;
    assert.deepEqual(await exit, [0, null]);
    const afterLate = snapshot();
    assert.deepEqual(afterLate, replacement);
    assert.deepEqual(custody(), endpoint);
    assert.equal(db.workerReports.settleWorkerReport({
      taskId: "next", dispatchId: dispatch, outcome: "succeeded", result: "successor-result",
    }).action, "settled");
    const result = proof.prepare(`SELECT t.status, t.result, d.retry_of_dispatch_id, p.send_attempt, p.never_sent_at
      FROM tasks t JOIN dispatch_contexts d ON d.task_id = t.id JOIN remote_placements p ON p.run_id = t.run_id
      WHERE d.id = ? AND p.task_id = 'far'`).get(dispatch);
    const final = [result.status, result.result, result.retry_of_dispatch_id, result.send_attempt, result.never_sent_at];
    const effects = readFileSync(file + ".effects", "utf8").trim().split("\n").map(line => JSON.parse(line));
    return { previousPid: old.pid, rejected, generation: run.consumer_generation, oldDispatch, dispatch, switchFailure,
      claimed, paused, frozen, endpoint, replacement, afterLate, late, negative, order, final, effects };
  } finally {
    if (old.exitCode === null && old.signalCode === null) old.kill("SIGKILL");
  }
}

function counterexample(file) {
  copyFileSync(seed, file);
  const db = new OrchestrationDb(file);
  try {
    const { owner } = install(db, []);
    db.taskStatus.updateTaskStatus("prepare", "completed");
    db.taskStatus.updateTaskStatus("prepare", "failed");
    for (const id of ["early", "far"]) assert.equal(db.tasks.getTask(id).status, "ready");
    const link = linkFor(db, owner.runId);
    const drift = [
      refusal(() => local(db, "early")) ?? "started",
      refusal(() => remote(db, link, "far")) ?? "reserved",
    ];
    const proof = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(proof.prepare("SELECT count(*) n FROM dispatch_contexts").get().n, drift[0] === "started" ? 1 : 0);
      assert.equal(proof.prepare("SELECT count(*) n FROM remote_placements").get().n, drift[1] === "reserved" ? 1 : 0);
    } finally { proof.close(); }
    return drift;
  } finally { db.close(); }
}

async function trace(index) {
  const file = "data/" + mode + "-" + index + ".db";
  const drift = counterexample(file + ".drift");
  copyFileSync(seed, file);
  const db = new OrchestrationDb(file);
  const proof = new DatabaseSync(file, { readOnly: true });
  const counters = db.db.prepare("SELECT total_changes() AS writes, last_insert_rowid() AS last");
  const decisions = [], sql = [], host = [];
  let prepared = 0, allocations = 0, crew = 0, mailCalls = 0;
  const originalPrepare = db.db.prepare;
  const random = crypto.randomBytes;
  const detach = db.crewChanges.subscribe(() => crew++);
  const record = () => {
    sql.push(prepared);
    host.push({ ...counters.get(), allocations, crew });
  };
  const start = performance.now();
  try {
    db.db.prepare = function (text, ...args) {
      prepared++;
      return originalPrepare.call(this, text, ...args);
    };
    crypto.randomBytes = function (size, ...args) {
      if (size === 6) allocations++;
      return random.call(this, size, ...args);
    };
    const { owner, policy } = install(db, decisions);
    const runId = owner.runId;
    const mail = { runId, consumerGeneration: 1 };
    if (mailActive) changeMailPolicy(db, mail, 0, { mode: "managed", version: 1, order: "fifo",
      select(snapshot, request) { mailCalls++; return sdk.selectMail(snapshot, request); } });
    const link = linkFor(db, runId);
    const gate = db.decisionGates.listGates({ taskId: "local" })[0];
    const refused = [refusal(() => local(db, "local")), refusal(() => remote(db, link, "remote"))];
    record();
    const message = { runId, from: "term_peer", to: "run:" + runId };
    db.db.exec("BEGIN IMMEDIATE");
    try {
      db.messages.insertMessage({ ...message, subject: "progress" });
      db.decisionGates.resolveGate(gate.id, "yes");
      db.messages.insertMessage({ ...message, subject: "question", type: "question", priority: "urgent" });
      db.taskStatus.updateTaskStatus("prepare", "completed");
      db.db.exec("COMMIT");
    } catch (error) {
      db.db.exec("ROLLBACK");
      throw error;
    }
    assert.equal(proof.prepare("SELECT status FROM tasks WHERE id='local'").get().status, "ready");
    assert.equal(proof.prepare("SELECT count(*) n FROM messages WHERE read=0").get().n, 2);
    record();
    refused.push(refusal(() => local(db, "rollback", {
      requiredCreatorDispatchId: "obsolete", mutationReceipt: {
        callerFingerprint: "caller", requestId: "rejected", method: "workerStart", payloadHash: "assignee",
      },
    })));
    const orphans = proof.prepare("SELECT count(*) n FROM mutation_receipts WHERE request_id='rejected'").get().n;
    assert.equal(db.tasks.getTask("rollback").status, "ready");
    const first = db.runDeliveries.getOrCreateRunDelivery({ ...mail, limit: 1 });
    const accepted = local(db, "local");
    const placed = remote(db, link, "remote");
    const later = remote(db, link, "remote");
    assert.equal(markRemotePlacementNeverSent(db, "remote", "key-remote", placed.sendAttempt), false);
    assert.equal(later.sendAttempt, 2);
    local(db, "other", { creator: { kind: "system" } });
    const messages = [first.messages[0].subject];
    record();
    if (active || mode === "shadow") {
      assert.throws(() => changeClaimPolicy(db, owner, 0, null));
      assert.throws(() => changeClaimPolicy(db, owner, 1, { ...policy, version: 2 }));
      changeClaimPolicy(db, owner, 1, null);
    }
    if (mailActive) changeMailPolicy(db, mail, 1, null);
    const replay = db.runDeliveries.getOrCreateRunDelivery({ ...mail, limit: 1 });
    assert.ok(replay.replayed && replay.delivery.id === first.delivery.id);
    const ack = () => db.runDeliveries.acknowledgeRunDelivery({ ...mail, deliveryId: replay.delivery.id,
      taker: { kind: "session", sessionId: actor } });
    assert.equal(ack().duplicate, false);
    const duplicate = ack().duplicate;
    const next = db.runDeliveries.takeRunDelivery({ ...mail, taker: { kind: "session", sessionId: actor } });
    messages.push(next.messages[0].subject);
    const dispatchId = accepted.dispatch.id;
    const settle = outcome => db.workerReports.settleWorkerReport({
      taskId: "local", dispatchId, outcome, result: "report-" + outcome,
    });
    const done = settle("succeeded");
    assert.deepEqual(done, { action: "settled", outcome: "succeeded", duplicate: false });
    const late = [settle("failed").code, done.code ?? null, settle("succeeded").duplicate];
    assert.equal(proof.prepare("SELECT result FROM tasks WHERE id='local'").get().result, "report-succeeded");
    record();
    const dispatches = proof.prepare(`SELECT d.task_id, d.status, w.state FROM dispatch_contexts d
      JOIN worker_dispatches w ON w.dispatch_id = d.id ORDER BY d.task_id`).all();
    const placement = proof.prepare("SELECT task_id, send_attempt, never_sent_at FROM remote_placements").get();
    const proofRows = proof.prepare("SELECT id, subject, read FROM messages ORDER BY sequence").all();
    assert.equal(proofRows.length, 2);
    assert.ok(proofRows.every(row => row.read === 1));
    const transfer = active ? await handover(db, file, proof, owner, policy, index) : null;
    return { refused, orphans, duplicate, late, drift, decisions, mailCalls, mails: messages, host, sql,
      start: dispatches.map(row => [row.task_id, row.status, row.state]),
      placement: [placement.task_id, placement.send_attempt, placement.never_sent_at],
      fenced: !!transfer, transfer, proofRows, claim: dispatchId, delivery: replay.delivery.id,
      elapsedMs: performance.now() - start };
  } finally {
    crypto.randomBytes = random;
    db.db.prepare = originalPrepare;
    detach();
    proof.close();
    db.close();
  }
}

if (mode === "stale") await oldReader();
else {
  if (mode === "native") createSeed();
  const rows = [];
  for (let i = 0; i < 3; i++) rows.push(await trace(i));
  writeFileSync(process.env.OUT + "/" + mode + ".json", JSON.stringify(rows) + "\n", { flag: "wx" });
}
