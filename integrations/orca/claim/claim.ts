import type { decidePart, Part } from "agentkernel-scheduler/v2";
import type { DispatchCreator } from "../dispatch-depth";
import type { OrchestrationDb } from "../orchestration-db";
import type { DecisionGateRow, TaskRow } from "../orchestration-records";
import { OrchestrationError } from "../../orchestration-error";
import { taskNotStartableError } from "../../coordinator/dispatch/task-dispatch-refusal";

type Owner = { runId: string; actor: string; generation: number };
type Policy = { version: 1; mode: "managed" | "shadow"; decide: typeof decidePart };
type Slot = { owner: Owner; revision: number; policy: Policy | null };
type Readiness = Extract<Part, { kind: "readiness" }>;
const claims = new WeakMap<OrchestrationDb, Map<string, Slot>>();

function requireConsumer(db: OrchestrationDb, owner: Owner, actor: string | null | undefined) {
  const run = db.runs.getRunRaw(owner.runId);
  if (actor !== owner.actor || !run || run.legacy || run.consumer_generation !== owner.generation ||
      run.coordinator_orca_session_id_generation !== owner.generation ||
      run.coordinator_orca_session_id !== owner.actor) {
    throw new OrchestrationError("consumer_fenced", "The Run claim consumer changed.");
  }
}

export function changeClaimPolicy(db: OrchestrationDb, owner: Owner, expected: number, policy: Policy | null) {
  const runs = claims.get(db) ?? new Map<string, Slot>();
  const current = runs.get(owner.runId);
  if (db.db.isTransaction || !owner.runId || !owner.actor || !Number.isSafeInteger(owner.generation) ||
      owner.generation < (current?.owner.generation ?? 1) || expected !== (current?.revision ?? 0)) {
    throw new Error("Claim policy changed");
  }
  if (policy !== null && (policy.version !== 1 || !["managed", "shadow"].includes(policy.mode) ||
      typeof policy.decide !== "function")) throw new Error("Unsupported claim policy");
  if (policy?.mode === "managed" || current?.policy?.mode === "managed") {
    requireConsumer(db, owner, owner.actor);
  }
  const revision = expected + 1;
  runs.set(owner.runId, { owner: { ...owner }, revision, policy: policy && Object.freeze({ ...policy }) });
  claims.set(db, runs);
  return revision;
}

export function requireClaimSession(db: OrchestrationDb, runId: string, session: string | null | undefined) {
  const slot = claims.get(db)?.get(runId);
  if (slot?.policy?.mode === "managed") {
    if (!db.db.isTransaction) throw new Error("Missing Orca claim transaction");
    requireConsumer(db, slot.owner, session);
  }
  return slot;
}

export function requireClaimActor(db: OrchestrationDb, runId: string, creator: DispatchCreator) {
  return requireClaimSession(db, runId, creator.kind === "system" ? null : creator.orcaSessionId);
}

export function decideStart(db: OrchestrationDb, task: TaskRow, gates: DecisionGateRow[],
  start: { creator: DispatchCreator; retryOf?: string }): boolean {
  const slot = requireClaimActor(db, task.run_id, start.creator);
  if (!slot?.policy || start.retryOf !== undefined) return false;
  const { policy, owner } = slot;
  const shadow = policy.mode === "shadow";
  try {
    const deps: unknown = JSON.parse(task.deps);
    if (!Array.isArray(deps)) throw new Error("Invalid dependencies");
    if (shadow && deps.length) return false;
    const dependencies: Readiness["dependencies"] = deps.map(id => {
      if (typeof id !== "string") throw new Error("Invalid dependency");
      const prior = db.tasks.getTask(id);
      if (!prior || prior.run_id !== task.run_id) throw new Error("Dependency outside Run");
      return Object.freeze({ id, status: prior.status === "completed" ? "succeeded" as const : "blocked" as const });
    });
    const pending = gates.filter(g => g.status === "pending").map(g => {
      if (g.run_id !== owner.runId || g.task_id !== task.id) throw new Error("Gate outside Run");
      return Object.freeze({ id: g.id, task: task.id, to: owner.actor });
    });
    const holds = task.status === "ready" || (pending.length && task.status === "blocked")
      ? [] : [Object.freeze({ id: task.status, task: task.id })];
    const decision = policy.decide(Object.freeze({ kind: "readiness", task: task.id,
      gates: Object.freeze(pending), holds: Object.freeze(holds), dependencies: Object.freeze(dependencies) }));
    if (shadow) return false;
    if (decision.kind !== "ready") {
      throw taskNotStartableError(db, `Task ${task.id} is waiting for admission.`, task);
    }
    return true;
  } catch (error) {
    if (shadow) return false;
    throw error;
  }
}
