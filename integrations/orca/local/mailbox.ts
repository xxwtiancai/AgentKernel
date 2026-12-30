import type { selectMail } from "agentkernel-scheduler/v2";
import type { OrchestrationDb } from "../orchestration-db";
import type { MessageRow } from "../orchestration-records";
import type { MailboxDeliveryParams } from "./role-mailbox-delivery";

type Binding = Pick<MailboxDeliveryParams, "runId" | "consumerGeneration">;
type Candidate = Pick<MessageRow, "id" | "sequence" | "priority" | "type">;
type Policy = {
  version: 1;
  mode: "shadow" | "managed";
  order: "priority" | "fifo";
  select: typeof selectMail;
};
type Slot = { version: number; generation: number; policy: Policy | null };
const installed = new WeakMap<OrchestrationDb, Map<string, Slot>>();

export function changeMailPolicy(db: OrchestrationDb, binding: Binding, expected: number, policy: Policy | null) {
  const { runId, consumerGeneration } = binding;
  const runs = installed.get(db) ?? new Map<string, Slot>();
  const current = runs.get(runId);
  if (db.db.isTransaction || (current?.version ?? 0) !== expected ||
      !Number.isSafeInteger(consumerGeneration) || consumerGeneration < (current?.generation ?? 1)) {
    throw new Error("Run mailbox changed");
  }
  if (policy !== null && (policy.version !== 1 || typeof policy.select !== "function" ||
      !["shadow", "managed"].includes(policy.mode) || !["priority", "fifo"].includes(policy.order))) {
    throw new Error("Unsupported mailbox policy");
  }
  const version = expected + 1;
  runs.set(runId, { version, generation: consumerGeneration, policy: policy && Object.freeze({ ...policy }) });
  installed.set(db, runs);
  return version;
}

export function runMailPolicy(db: OrchestrationDb, params: MailboxDeliveryParams) {
  if (params.mailboxHandle !== "run:" + params.runId || params.selectMessageIds ||
      params.filterMessages || params.audienceScope || params.consumerSource) return;
  const slot = installed.get(db)?.get(params.runId);
  if (!slot?.policy) return;
  if (slot.generation !== params.consumerGeneration) {
    if (slot.policy.mode === "managed") throw new Error("Rebind the Run mailbox before selecting mail");
    return;
  }
  return slot.policy;
}

function choose(policy: Policy, params: MailboxDeliveryParams, limit: number, rows: Candidate[], complete: boolean) {
  const { runId: scope, mailboxHandle: actor, consumerGeneration: generation } = params;
  const reader = Object.freeze({ scope, actor, generation, instance: actor + "/" + generation });
  const entries = Object.freeze(rows.map(({ id, sequence, type, priority }) =>
    Object.freeze({ id, sequence, type, priority, scope, to: actor, generation, unread: true, visible: true })));
  const revision = entries.reduce((max, entry) => Math.max(max, entry.sequence), 0);
  const types = Object.freeze([...new Set(entries.map(entry => entry.type))]);
  return policy.select(Object.freeze({ entries, reader, complete, revision, order: policy.order, authorized: true }),
    Object.freeze({ ...reader, revision, limit, types }));
}

export function selectRunMail(db: OrchestrationDb, policy: Policy, params: MailboxDeliveryParams, limit: number) {
  if (!db.db.isTransaction) throw new Error("Run selection requires the host transaction");
  const rows = db.db.prepare(`SELECT id, sequence, priority, type FROM messages
    WHERE run_id = ? AND to_handle = ? AND read = 0 AND delivery_contract = 'current_delivery'`)
    .all(params.runId, params.mailboxHandle) as Candidate[];
  if (params.wakeTypes?.length && !rows.some(row => params.wakeTypes!.includes(row.type))) return [];
  const result = choose(policy, params, limit, rows, true);
  if (result.kind !== "selected") throw new Error("No verified Run selection");
  const allowed = new Set(rows.map(row => row.id));
  if (result.messageIds.length !== Math.min(limit, rows.length) ||
      result.messageIds.some(id => !allowed.delete(id))) throw new Error("Invalid Run selection");
  return [...result.messageIds];
}

export function observeRunMail(policy: Policy, params: MailboxDeliveryParams, limit: number, rows: Candidate[]) {
  try {
    choose(policy, params, limit, rows, rows.length < limit);
  } catch {
    // An observer cannot abort a native delivery.
  }
}
