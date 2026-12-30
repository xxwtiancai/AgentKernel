import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const mode = process.argv[2];
const managed = mode === "managed";
const require = createRequire(import.meta.url);
const sdk = managed ? require("agentkernel-scheduler/v2") : null;
const { OrchestrationDb, reconcileLifecycleMessage, registerReports, captureReport } =
  require(managed ? "./candidate.cjs" : "./native.cjs");
const file = "data/reports-" + mode + ".db";
const actor = "11111111-1111-4111-8111-111111111111";
const successor = "22222222-2222-4222-8222-222222222222";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const artifact = readFileSync("./trace.mjs");
const changed = readFileSync("./report-trace.mjs");
assert.notEqual(hash(artifact), hash(changed));
let db = new OrchestrationDb(file);
const proof = new DatabaseSync(file, { readOnly: true });
const run = db.runs.createRun({ objective: "public report boundary", coordinatorHandle: null,
  coordinatorPaneKey: null, coordinatorOrcaSessionId: actor });
const runId = run.id;
const decisions = [];
const row = { decisions };
function observe(report, authority) {
  const decision = sdk.assessReport(report, authority);
  decisions.push({ decision, binding: report.binding, current: authority.current, prior: authority.prior?.binding ?? null,
    authorized: authority.authorized, transaction: db.db.isTransaction,
    frozen: [report, report.binding, authority, authority.current, authority.prior, authority.prior?.binding]
      .filter(Boolean).every(Object.isFrozen) });
  return decision;
}
function register() {
  if (managed) registerReports(db, { runId, actor, generation: run.consumer_generation }, observe);
}
let count = 0;
function start(taskId, bytes, retryOf) {
  if (!retryOf) db.tasks.createTask({ id: taskId, runId, spec: taskId });
  const { dispatch } = db.workerStarts.createStartingWorkerDispatch({ taskId, retryOf,
    creator: { kind: "session", orcaSessionId: actor }, maxDepth: 2,
    startOptions: bytes ? { artifactSHA256: hash(bytes) } : {},
  });
  const n = ++count;
  const source = { dispatchId: dispatch.id, handle: "term_" + n, paneKey: "tab_" + n + ":leaf_" + n,
    processIncarnation: "worker:" + process.pid + ":" + n };
  db.workerAuthority.prepareStartingWorkerAuthority({ ...source, worktreeId: "project_" + n,
    effects: [], setupState: "ready", terminalOwnership: "created" });
  db.workerDispatches.markWorkerDispatchReady(dispatch.id);
  return { taskId, source };
}
function message(worker, body, { bytes = artifact, outcome = "succeeded", taskId = worker.taskId,
  pane = worker.source.paneKey, attest = true } = {}) {
  const source = worker.source;
  return db.messages.commitMessageMutation(() => {
    const msg = db.messages.insertMessage({ type: "worker_done", runId, subject: "Review", body,
      from: source.handle, senderPaneKey: pane, to: "run:" + runId, senderDispatchId: source.dispatchId,
      payload: JSON.stringify({ taskId, dispatchId: source.dispatchId, outcome }),
    });
    if (managed && attest) captureReport(db, msg.id, source, bytes);
    return msg.id;
  });
}
function receive(id) {
  try {
    const result = reconcileLifecycleMessage(db, db.inbox.getMessageById(id));
    return result.code ?? result.action;
  } catch (error) {
    if (!["operation_unknown", "consumer_fenced"].includes(error.code)) throw error;
    return error.code;
  }
}
const stored = task => proof.prepare("SELECT status, result FROM tasks WHERE id=?").get(task);
const facts = () => proof.prepare("SELECT count(*) n FROM attempt_observation_facts WHERE facet='worker_report'").get().n;
try {
  register();
  const one = start("one", artifact);
  const wrong = start("wrong", artifact);
  const unknown = start("unknown");
  const old = start("retried", artifact);
  const revoked = start("revoked", artifact);
  if (managed) {
    const before = proof.prepare("SELECT count(*) AS n FROM messages").get().n;
    const replaced = { ...one, source: { ...one.source, processIncarnation: "replaced" } };
    assert.throws(() => message(replaced, "stale process"), { code: "worker_identity_changed" });
    assert.equal(proof.prepare("SELECT count(*) AS n FROM messages").get().n, before);
    assert.equal(proof.prepare("SELECT count(*) AS n FROM agentkernel_report_inputs").get().n, 0);
  }
  row.foreign = receive(message(one, "forged", { pane: "tab_other:other", attest: false }));
  row.mismatch = receive(message(one, "wrong", { taskId: wrong.taskId, attest: false }));
  assert.equal(facts(), 0);
  const first = message(one, "first");
  const repeat = message(one, "first");
  const different = message(one, "changed");
  db.db.exec("BEGIN IMMEDIATE");
  try {
    assert.equal(receive(first), "completed");
    assert.equal(db.tasks.getTask("one").status, "completed");
    assert.equal(stored("one").status, "dispatched");
  } finally { db.db.exec("ROLLBACK"); }
  assert.equal(facts(), 0);
  row.rolledBack = stored("one").status === "dispatched";
  row.applied = [receive(first)];
  db.close();
  db = new OrchestrationDb(file);
  register();
  row.applied.push(receive(first), receive(repeat));
  row.conflict = receive(different);
  row.result = JSON.parse(stored("one").result).body;
  row.priorAccepted = facts();
  row.wrongVersion = receive(message(wrong, "not the reviewed file", { bytes: changed }));
  row.missing = receive(message(unknown, "no verified assignment"));
  const failure = message(old, "failed", { outcome: "failed" });
  const superseded = message(old, "late success");
  assert.equal(receive(failure), "failed");
  const fresh = start("retried", changed, old.source.dispatchId);
  row.superseded = receive(superseded);
  row.history = receive(failure);
  assert.equal(stored("retried").status, "dispatched");
  assert.equal(receive(message(fresh, "second", { bytes: changed })), "completed");
  row.retry = JSON.parse(stored("retried").result).body;
  const held = message(revoked, "after transfer");
  db.runBindings.bindRun({ runId, coordinatorHandle: null, coordinatorPaneKey: null,
    coordinatorOrcaSessionId: successor });
  row.revoked = receive(held);
  if (managed) {
    const prior = decisions.find(d => d.binding.attempt === old.source.dispatchId);
    const current = decisions.find(d => d.binding.attempt === fresh.source.dispatchId);
    row.crossed = sdk.assessReport({ binding: current.binding, result: row.retry },
      { authorized: true, current: current.current, prior: { binding: prior.binding, result: row.retry } });
  }
  row.starts = proof.prepare("SELECT count(*) n FROM dispatch_contexts").get().n;
  row.committed = facts();
  row.tasks = proof.prepare("SELECT id, status FROM tasks WHERE run_id=? ORDER BY id").all(runId);
  row.observations = proof.prepare(`SELECT id, dispatch_id, task_id FROM attempt_observation_facts
    WHERE facet='worker_report' ORDER BY rowid`).all();
  row.dispatches = proof.prepare(`SELECT d.id, d.run_id, d.task_id, d.status, d.consumer_generation, d.process_incarnation,
    d.retry_of_dispatch_id, r.id AS resource, w.start_options FROM dispatch_contexts d
    JOIN worker_terminal_resources r ON r.owner_dispatch_id=d.id
    JOIN worker_dispatches w ON w.dispatch_id=d.id ORDER BY d.rowid`).all();
  if (managed) row.inputs = proof.prepare(`SELECT message, run, binding, result, coordinator, epoch
    FROM agentkernel_report_inputs ORDER BY rowid`).all();
} finally {
  writeFileSync(process.env.OUT + "/reports-" + mode + ".json", JSON.stringify(row) + "\n", { flag: "wx" });
  proof.close();
  db.close();
}
