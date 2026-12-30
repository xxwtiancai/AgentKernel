import { decidePart } from "agentkernel-scheduler/v2";

const runtimes = new WeakMap();
const initial = Object.freeze({ mode: "native", epoch: 0 });
const state = (queue, thread) => runtimes.get(queue)?.get(thread) ?? initial;

export function switchCompletion(queue, thread, expected, mode) {
  if (!queue || typeof queue !== "object" || typeof thread !== "string" || !thread.trim() ||
      !["native", "shadow", "managed"].includes(mode)) throw new TypeError("Unsupported completion scope");
  const previous = state(queue, thread);
  if (expected !== previous.epoch || !Number.isSafeInteger(expected + 1)) {
    throw Object.assign(new Error("Stale completion owner"), { code: "stale" });
  }
  if (mode === previous.mode) return expected;
  const controls = runtimes.get(queue) ?? new Map();
  controls.set(thread, { mode, epoch: expected + 1 });
  runtimes.set(queue, controls);
  return expected + 1;
}

function eligible(thread, projection, completion, undelivered) {
  const run = projection.runs.find(item => item.id === completion.parentRunId);
  const cohort = run?.delegatedCompletion;
  const current = cohort?.delivery;
  if (!current || !run || run.threadId !== projection.thread.id) return;
  const invoke = (scope, principal, term) => ({
    scope, principal, entry: "completion", operation: "request", generation: term.generation,
    build: "d162d2b4", deployment: "local", target: scope, policy: "parent-mailbox",
    params: { messageId: term.messageId },
  });
  const authority = decidePart({
    kind: "capability",
    request: invoke(thread, completion.parentRunId, completion),
    evidence: {
      request: invoke(projection.thread.id, run.id, current),
      allowed: cohort.disposition === "open",
    },
  });
  if (authority.kind !== "allowed") return;
  const arrived = projection.messages.some(message => message.id === current.messageId);
  const advice = decidePart({
    kind: "delivery",
    message: {
      id: current.messageId, kind: "result", from: run.id, to: thread,
      task: run.id, attempt: String(current.generation), body: current.messageId,
      delivery: arrived && !undelivered(projection, current.messageId) ? "accepted" : "pending",
    },
    target: { state: "busy", caps: { routes: ["queue"], lookup: true, dedup: true, cancel: false } },
  });
  if (advice.kind === "deliver" && advice.route === "queue") return current;
}

export function decideCompletion(queue, thread, projection, completion, native, undelivered) {
  const owner = state(queue, thread);
  const current = () => owner === state(queue, thread);
  if (owner.mode === "native") return { ...owner, current, delivery: native(projection, completion) };
  if (owner.mode === "managed") {
    return { ...owner, current, delivery: eligible(thread, projection, completion, undelivered) };
  }
  const delivery = native(projection, completion);
  try {
    const advice = eligible(thread, projection, completion, undelivered);
    return { ...owner, current, delivery, agrees: advice === delivery };
  } catch {
    return { ...owner, current, delivery, agrees: false };
  }
}
