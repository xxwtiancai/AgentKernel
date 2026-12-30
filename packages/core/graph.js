/** @import {Attempt, Context, Id, Mail, Target, Task} from "../agentkernel/coordination.js" */

/** @param {unknown} value @param {string} label @returns {asserts value is string} */
export function id(value, label = "id") {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Invalid " + label);
}

/** @param {unknown} value @returns {asserts value is string} */
export function text(value) {
  if (typeof value !== "string") throw new TypeError("Expected text or an opaque reference");
}

/** @param {readonly string[]} values */
export function uniqueIds(values) {
  if (!Array.isArray(values)) throw new TypeError("Expected an array of ids");
  for (const value of values) id(value);
  if (new Set(values).size !== values.length) throw new Error("Duplicate dependency");
}

/** @template T @param {Map<Id,T>} map @param {Id} key @returns {T} */
export function get(map, key) {
  const value = map.get(key);
  if (value === undefined) throw new Error("Unknown id: " + key);
  return value;
}

/** @param {Context} ctx @param {Id} who */
export function target(ctx, who) {
  return Object.hasOwn(ctx.targets, who) ? ctx.targets[who] : undefined;
}

/** @param {Task} task */
export function terminal(task) {
  return ["succeeded", "failed", "cancelled"].includes(task.status);
}

/** @param {Mail} message @param {Target | undefined} endpoint */
export function deliveryRoute(message, endpoint) {
  if (message.delivery !== "pending" || !endpoint ||
      endpoint.state === "offline" || endpoint.state === "held") return;
  const busy = endpoint.state === "busy";
  return endpoint.caps.routes.find(r => r === "queue" ||
    (r === "steer" && busy) || (r === "wake" && !busy && message.kind !== "note"));
}

/**
 * Evaluate the entire batch before issuing any grants. The stack also covers
 * dependencies introduced by park, including children waiting on their parent.
 * @param {Map<Id, Task>} tasks
 * @param {Map<Id, Mail>} mail
 * @param {Map<Id, Mail>} answers
 * @param {(task: Task, visit: (other: Id) => void) => boolean} [held]
 */
export function refresh(tasks, mail, answers, held) {
  const responders = new Map();
  for (const t of tasks.values()) if (t.question) responders.set(t.question, t);
  const visiting = new Set();
  const visited = new Set();

  /** @param {Task} task */
  function visit(task) {
    if (visited.has(task.id) || terminal(task)) return;
    if (visiting.has(task.id)) throw new Error("Dependency cycle at " + task.id);
    visiting.add(task.id);
    let failed = false;
    let blocked = held?.(task, other => visit(get(tasks, other))) ?? false;
    let waiting = false;

    /** @param {Task} other */
    const complete = other => {
      visit(other);
      if (other.status === "failed" || other.status === "cancelled" || other.dependencyFailed) {
        failed = true;
      }
      return other.status === "succeeded";
    };
    for (const dep of task.after) {
      if (!complete(get(tasks, dep))) blocked = true;
    }
    for (const wait of task.waitsFor) {
      if (wait.kind === "task") {
        if (!complete(get(tasks, wait.id))) waiting = true;
      } else {
        const question = get(mail, wait.id);
        if (question.kind !== "question" || question.attempt !== task.current ||
            question.task !== task.id) throw new Error("Unrelated question");
        if (!answers.has(wait.id)) {
          const responder = responders.get(wait.id);
          if (responder) complete(responder);
          if (question.delivery === "rejected") failed = true;
          waiting = true;
        }
      }
    }
    if (["ready", "blocked", "waiting"].includes(task.status)) {
      if (failed) task.dependencyFailed = true;
      else delete task.dependencyFailed;
      task.status = failed || blocked ? "blocked" : waiting ? "waiting" : "ready";
    }
    visiting.delete(task.id);
    visited.add(task.id);
  }
  for (const task of tasks.values()) visit(task);
}

/** @param {readonly string[] | undefined} previous @param {Iterable<string>} current */
export function rotation(previous, current) {
  const live = new Set(current);
  const order = new Set(previous?.filter(lane => live.has(lane)));
  for (const lane of live) order.add(lane);
  return order;
}

/**
 * Preserve registration order independently of host eligibility order.
 * Append new lanes behind the existing rotation. A cursor over the task
 * array alone lets a continuous stream of new lanes starve old siblings.
 * @param {Iterable<Task>} tasks
 * @param {Iterable<Attempt>} attempts
 * @param {Context} ctx
 * @param {{ lastLane?: Id, laneOrder?: readonly Id[] }} cursor
 * @param {Id | undefined} requested
 * @param {(subject: Id, code: string) => void} reason
 */
export function choose(tasks, attempts, ctx, cursor, requested, reason) {
  let slots = ctx.capacity;
  for (const attempt of attempts) if (attempt.grant) slots--;
  const eligible = new Set(ctx.eligible);
  /** @type {Map<Id, Task | undefined>} */
  const lanes = new Map();
  for (const task of tasks) {
    if (terminal(task)) continue;
    if (!lanes.has(task.lane)) lanes.set(task.lane, undefined);
    if (requested !== undefined && task.id !== requested) continue;
    if (task.status === "blocked") {
      reason(task.id, task.dependencyFailed ? "dependency_failed" : "dependency");
    } else if (task.status === "waiting") {
      reason(task.id, task.waitsFor.some(w => w.kind === "question") ? "question" : "dependency");
    } else if (task.status === "uncertain") {
      reason(task.id, "unknown");
    } else if (task.status === "ready") {
      const endpoint = target(ctx, task.target);
      if (!eligible.has(task.id) || !endpoint) reason(task.id, "not_eligible");
      else if (endpoint.state === "held") reason(task.id, "held");
      else if (endpoint.state !== "idle") reason(task.id, "target_busy");
      else if (slots <= 0) reason(task.id, "capacity");
      else if (ctx.admission === "host" && !requested) reason(task.id, "awaiting_admission");
      else if (!lanes.get(task.lane)) lanes.set(task.lane, task);
    }
  }
  const order = rotation(cursor.laneOrder, lanes.keys());
  const first = [...order].find(lane => lane !== cursor.lastLane && lanes.has(lane) && lanes.get(lane));
  const selected = lanes.get(first ?? cursor.lastLane ?? "");
  if (selected) {
    order.delete(selected.lane);
    order.add(selected.lane);
  }
  return { selected, laneOrder: [...order] };
}
