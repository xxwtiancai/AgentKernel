import { planCompletion } from "agentkernel-scheduler/v2";

const contexts = new WeakMap();
const off = Object.freeze({ mode: "native", generation: 0 });
const authority = (runtime, thread) => contexts.get(runtime)?.get(thread) ?? off;

export function switchCohort(runtime, thread, expected, mode, observe) {
  if (!runtime || typeof runtime !== "object" || typeof thread !== "string" || !thread.trim() ||
      !["native", "shadow", "kernel"].includes(mode) ||
      (observe !== undefined && typeof observe !== "function")) throw new TypeError("Invalid cohort control");
  const prior = authority(runtime, thread);
  if (expected !== prior.generation || !Number.isSafeInteger(expected + 1)) {
    throw Object.assign(new Error("Stale cohort control"), { code: "stale" });
  }
  const state = contexts.get(runtime) ?? new Map();
  const generation = expected + 1;
  state.set(thread, Object.freeze({ mode, generation, observe }));
  contexts.set(runtime, state);
  return generation;
}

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
  const owner = authority(runtime, thread);
  const { mode, generation, observe } = owner;
  if (mode === "native") return;
  let facts, choice;
  try {
    facts = capture(input, isLive);
    choice = planCompletion(facts);
  } catch (error) {
    if (mode === "kernel") throw error;
  }
  if (authority(runtime, thread) !== owner || (mode === "kernel" && choice.kind === "unknown")) {
    throw Object.assign(new Error("Incomplete or superseded completion batch"), { code: "incomplete" });
  }
  return {
    decision: mode === "kernel" ? choice : undefined,
    observe(result) {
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
