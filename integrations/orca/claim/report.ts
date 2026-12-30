import { createHash } from "node:crypto";
import type { assessReport, BoundReport, ReportBinding } from "agentkernel-scheduler/v2";
import type { OrchestrationDb } from "../orchestration-db";
import type { DispatchContextRow, WorkerReportOutcome, WorkerReportSettlement } from "../orchestration-records";
import { OrchestrationError } from "../../orchestration-error";
import { assertWorkerCanReport } from "../../workers/reports/worker-report-admission";

type Owner = { runId: string; actor: string; generation: number };
type Source = { dispatchId: string; handle: string; paneKey: string; processIncarnation: string };
type Input = { outcome: WorkerReportOutcome; result: string; observation?: { id: string; authorityId: string }; continuesWorker?: true };
type Policy = { owner: Owner; assess: typeof assessReport };
const policies = new WeakMap<OrchestrationDb, Map<string, Policy>>();
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

function currentOwner(db: OrchestrationDb, owner: Owner) {
  const run = db.runs.getRunRaw(owner.runId);
  return !!run && !run.legacy && run.consumer_generation === owner.generation &&
    run.coordinator_orca_session_id_generation === owner.generation && run.coordinator_orca_session_id === owner.actor;
}

export function registerReports(db: OrchestrationDb, owner: Owner, assess: typeof assessReport | null) {
  if (db.db.isTransaction || !owner.actor || !currentOwner(db, owner)) {
    throw new OrchestrationError("consumer_fenced", "Report owner is not current.");
  }
  const scopes = policies.get(db) ?? new Map<string, Policy>();
  if (!assess) {
    scopes.delete(owner.runId);
    return;
  }
  db.db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_report_inputs (
    message TEXT PRIMARY KEY, run TEXT NOT NULL, coordinator TEXT NOT NULL, epoch INTEGER NOT NULL,
    binding TEXT NOT NULL, result TEXT NOT NULL
  ) STRICT`);
  scopes.set(owner.runId, { owner: { ...owner }, assess });
  policies.set(db, scopes);
}

function binding(db: OrchestrationDb, dispatch: DispatchContextRow, version: string): ReportBinding | null {
  const resource = db.workerTerminals.getWorkerTerminalResourceByOwner(dispatch.id);
  if (!resource || !dispatch.process_incarnation || resource.process_incarnation !== dispatch.process_incarnation ||
      !/^[a-f0-9]{64}$/.test(version)) return null;
  return Object.freeze({ scope: dispatch.run_id, operation: dispatch.task_id, attempt: dispatch.id,
    grant: resource.id, instance: dispatch.process_incarnation, generation: dispatch.consumer_generation, version });
}

function resultKey(value: Record<string, unknown>) {
  return digest(JSON.stringify([value.outcome, value.reportedBy, value.subject, value.body, value.filesModified, value.reportPath]));
}

export function captureReport(db: OrchestrationDb, id: string, source: Source, artifact: Uint8Array) {
  if (!db.db.isTransaction || !(artifact instanceof Uint8Array)) throw new Error("Missing host report transaction");
  const message = db.inbox.getMessageById(id);
  const dispatch = db.dispatches.getDispatchContextById(source.dispatchId);
  const policy = dispatch && policies.get(db)?.get(dispatch.run_id);
  if (!message || !dispatch || !policy || !currentOwner(db, policy.owner) ||
      message.run_id !== dispatch.run_id || message.type !== "worker_done" ||
      message.sender_pane_key !== source.paneKey || message.from_handle !== source.handle ||
      dispatch.assignee_handle !== source.handle) throw new Error("Report source mismatch");
  const worker = db.workerDispatches.getWorkerDispatch(dispatch.id);
  assertWorkerCanReport({ dispatchId: dispatch.id, from: source.handle, workerState: worker?.state,
    processCurrent: db.workerStops.isDispatchProcessCurrent(source) });
  const input = binding(db, dispatch, digest(artifact));
  const payload = JSON.parse(message.payload ?? "null");
  if (!input || !worker || worker.state !== "ready" || dispatch.status !== "dispatched" ||
      payload?.taskId !== dispatch.task_id || payload.dispatchId !== dispatch.id) throw new Error("Unverified report");
  const result = resultKey({ outcome: payload.outcome, reportedBy: message.from_handle, subject: message.subject, body: message.body,
    filesModified: Array.isArray(payload.filesModified) && payload.filesModified.every((v: unknown) => typeof v === "string")
      ? payload.filesModified : [], reportPath: typeof payload.reportPath === "string" ? payload.reportPath : null });
  db.db.prepare("INSERT INTO agentkernel_report_inputs VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, dispatch.run_id, policy.owner.actor, policy.owner.generation, JSON.stringify(input), result);
}

function readInput(db: OrchestrationDb, owner: Owner, id: string) {
  const row = db.db.prepare("SELECT binding, result, coordinator, epoch FROM agentkernel_report_inputs WHERE message=? AND run=?")
    .get(id, owner.runId);
  if (!row || typeof row.binding !== "string" || typeof row.result !== "string") {
    throw new OrchestrationError("operation_unknown", "Worker report has no authenticated input.");
  }
  const report: BoundReport = Object.freeze({ binding: Object.freeze(JSON.parse(row.binding)), result: row.result });
  return { report, sameOwner: row.coordinator === owner.actor && row.epoch === owner.generation };
}

export function classifyReport(db: OrchestrationDb, dispatch: DispatchContextRow, params: Input): WorkerReportSettlement | undefined {
  const policy = policies.get(db)?.get(dispatch.run_id);
  if (!policy || !params.continuesWorker) return;
  if (!db.db.isTransaction || !params.observation) throw new Error("Unbound worker report");
  const result = JSON.parse(params.result);
  const receipt = params.observation;
  const { report, sameOwner } = readInput(db, policy.owner, result.messageId);
  const authorized = sameOwner && currentOwner(db, policy.owner) && report.binding.attempt === dispatch.id &&
    receipt.authorityId === "run_home:" + dispatch.run_id && receipt.id === "worker_report:" + result.messageId &&
    result.outcome === params.outcome && resultKey(result) === report.result &&
    db.workerStops.isDispatchProcessCurrent({ dispatchId: dispatch.id, paneKey: dispatch.assignee_pane_key,
      processIncarnation: report.binding.instance });
  const latest = authorized ? db.dispatches.getDispatchContext(dispatch.task_id) : undefined;
  const worker = latest && db.workerDispatches.getWorkerDispatch(latest.id);
  const version = worker && JSON.parse(worker.start_options)?.artifactSHA256;
  const current = latest && typeof version === "string" ? binding(db, latest, version) : null;
  const accepted = authorized ? db.attemptObservations.getAttemptObservationFacts(dispatch.id)
    .find(fact => fact.facet === "worker_report" && fact.payload.status === "accepted") : undefined;
  const prior = accepted && readInput(db, policy.owner, accepted.id.slice("worker_report:".length)).report;
  const decision = policy.assess(report, Object.freeze({ authorized, current, ...(prior && { prior }) }));
  if (decision === "apply" && authorized) return;
  if (decision === "denied" || !authorized) throw new OrchestrationError("consumer_fenced", "Report authority changed.");
  if (decision === "duplicate" || (decision === "stale" && accepted?.id === receipt.id)) {
    return { action: "settled", outcome: params.outcome, duplicate: true };
  }
  if (decision === "stale" || decision === "conflict") {
    return { action: "rejected", code: decision === "stale" ? "stale_dispatch" : "inactive_dispatch",
      reason: "Worker report " + decision + "." };
  }
  throw new OrchestrationError("operation_unknown", "Worker report requires reconciliation.");
}
