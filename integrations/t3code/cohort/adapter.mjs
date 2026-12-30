import { planCompletion, decidePart } from "agentkernel-scheduler/v2";
import { authority, checkClaim } from "./owner.mjs";
export { switchCohort, currentClaim, checkClaim, schema } from "./owner.mjs";

export function capture(input, isLive) {
  const { parentProjection: projection, task, updatedTask, parentRun: parent, pending, applied } = input;
  const thread = projection.thread;
  const cohort = parent?.delegatedCompletion;
  const batch = cohort?.delivery;
  const record = batch && projection.messages.find(m => m.id === batch.messageId);
  const run = record && projection.runs.find(r => r.id === record.runId);
  const complete = task.id === updatedTask.id && task.threadId === thread.id &&
    updatedTask.threadId === thread.id && task.runId === updatedTask.runId &&
    (!parent || parent.threadId === thread.id) &&
    (!record || record.threadId === thread.id) && (!run || run.threadId === thread.id) &&
    Array.isArray(pending) && Array.isArray(applied);
  return Object.freeze({
    complete,
    pending: Object.freeze([...(pending ?? [])]), applied: Object.freeze([...(applied ?? [])]),
    archived: thread.archivedAt !== null, deleted: thread.deletedAt !== null,
    task: Object.freeze({ id: task.id, parent: task.runId, wake: task.completionWake ?? "settled_only",
      delivery: updatedTask.completionDelivery?.state ?? "unobserved" }),
    parent: parent ? Object.freeze({
      id: parent.id, live: isLive(parent), open: !cohort || cohort.disposition === "open",
      nextGeneration: cohort?.nextGeneration ?? 1,
      batch: batch ? Object.freeze({
        generation: batch.generation, message: batch.messageId, tasks: Object.freeze([...batch.taskIds]),
        record: record ? Object.freeze({ id: record.id, run: record.runId }) : null,
        run: run ? Object.freeze({ id: run.id, queued: run.status === "queued", input: run.userMessageId }) : null,
      }) : null,
    }) : null,
  });
}

function matches(input, choice, result) {
  if (!choice || choice.kind === "unknown") return false;
  const state = result.task.completionDelivery?.state;
  if (choice.kind === "suppress" || choice.kind === "delay") {
    return !result.offer && !result.parentRun && !result.message &&
      (choice.kind === "delay" ? state === "pending" :
        choice.state === "unchanged" ? result.task === input.updatedTask : state === "disposed");
  }
  const batch = result.parentRun?.delegatedCompletion?.delivery;
  if (!batch || state !== "claimed" || batch.generation !== choice.generation ||
      batch.taskIds.length !== choice.tasks.length || !batch.taskIds.every((id, i) => id === choice.tasks[i])) {
    return false;
  }
  if (choice.kind === "reserve") return result.offer && !!batch.messageId && !result.message;
  return batch.messageId === choice.message && result.offer === choice.offer &&
    (choice.offer ? !result.message : result.message?.id === choice.message);
}

export function selectCohort(runtime, input, isLive) {
  const thread = input.parentProjection.thread.id;
  const { proof, observe } = authority(runtime, thread, "delivery");
  const { mode, generation } = proof;
  if (mode === "native") return;
  let facts, choice;
  try {
    facts = capture(input, isLive);
    choice = planCompletion(facts);
  } catch (error) {
    if (mode === "kernel") throw error;
  }
  if (mode === "kernel" && choice.kind === "unknown") {
    throw Object.assign(new Error("Incomplete or superseded completion batch"), { code: "incomplete" });
  }
  return {
    decision: mode === "kernel" ? choice : undefined,
    observe(result) {
      if (mode === "kernel") checkClaim(runtime, proof);
      if (observe) {
        try {
          observe(Object.freeze({ mode, generation, facts, choice, agrees: matches(input, choice, result) }));
        } catch {
          // An observation failure must never retry or suppress a committed host operation.
        }
      }
    },
  };
}

function decideRole(runtime, thread, role, original, selected) {
  const { proof, observe } = authority(runtime, thread, role);
  const { mode, generation } = proof;
  const actual = mode === "kernel" ? selected() : original();
  if (mode === "shadow" || (observe && mode === "kernel")) {
    try {
      const advice = mode === "shadow" ? selected() : actual;
      observe?.(Object.freeze({ mode, generation, role, allowed: advice, agrees: advice === actual }));
    } catch {
      // A failure to collect the optional comparison cannot alter the native choice.
    }
  }
  return { proof, allowed: actual };
}

export function admission(runtime, command, parent, node) {
  const { generation } = authority(runtime, command.parentThreadId, "dispatch").proof;
  const request = (thread, run) => ({
    scope: thread, generation, entry: "delegate", principal: run, target: command.parentNodeId,
    operation: "request", policy: "parent-node", build: "d162d2b4", deployment: "local",
    params: { provider: command.modelSelection.instanceId },
  });
  return decideRole(runtime, command.parentThreadId, "dispatch",
    () => !!node && node.runId === parent.id && parent.rootNodeId !== null,
    () => decidePart({ kind: "capability", request: request(command.parentThreadId, command.parentRunId),
      evidence: node?.runId ? { request: request(parent.threadId, node.runId),
        allowed: parent.rootNodeId !== null && node.id === command.parentNodeId } : undefined,
    }).kind === "allowed");
}

export function question(runtime, task, request, live, response) {
  const waiting = task.completionWake === "settled_only" && response === "live";
  return decideRole(runtime, task.threadId, "delivery", () => !(waiting && live),
    () => decidePart({ kind: "delivery",
      message: { kind: "question", id: request.id, task: task.id, attempt: task.runId, to: task.threadId,
        from: task.childThreadId, body: request.id, delivery: request.status },
      target: { state: waiting && live ? "held" : "busy",
        caps: { routes: ["queue"], lookup: true, dedup: true, cancel: false } },
    }).kind === "deliver");
}
