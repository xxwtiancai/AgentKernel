/** @import {Action, Context, Fact, Handle, Id, Job, ResultError, Task, Team, Turn, TurnResult, WaitingItem, Worker} from "../agentkernel/coordination.js" */
/** @import {Blocker, Inspection} from "../agentkernel/agents.js" */
/** @typedef {Extract<Action['intent'], { kind: "start" | "resume" }>} Start */
/** @typedef {(turn: Turn, grant: Id, rootTaskId: Id) => ReturnType<Worker>} Executable */
import { id, text, terminal, uniqueIds } from "../core/graph.js";
import { initialSnapshot, plan } from "../core/plan.js";

const CALLER = "@caller";
const HOST = "@host";

export class RetryableFailure extends Error {}

/** @param {Id} taskId @param {ResultError['code']} code @param {unknown} [cause] */
function failure(taskId, code, cause) {
  return Object.assign(new Error("Task " + taskId + ": " + code, { cause }), { taskId, code });
}

/**
 * A team is one isolated, in-memory host. The planner owns all scheduling
 * and wait edges. This driver owns promises, local names and abort signals.
 * @param {{ agents: Readonly<Record<string, Worker>>, concurrency: number, maxDepth?: number }} options
 * @returns {Team}
 */
export function createTeam({ agents, concurrency, maxDepth }) {
  /** @type {Record<string, Executable>} */
  const workers = Object.create(null);
  for (const [name, worker] of Object.entries(agents)) {
    if (typeof worker !== "function") throw new TypeError("Invalid agent");
    workers[name] = turn => worker(turn);
  }
  return createDriver({ agents: workers, concurrency, maxDepth }, plan).team;
}

/**
 * @param {{ agents: Readonly<Record<string, Executable>>, concurrency: number, maxDepth?: number }} options
 * @param {typeof plan} decide
 * @param {string} [scope]
 */
export function createDriver({ agents, concurrency, maxDepth = 32 }, decide, scope) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("Invalid concurrency");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) throw new RangeError("Invalid maxDepth");
  const workers = new Map(Object.entries(agents));
  /** @type {Context['targets']} */
  const targets = Object.fromEntries([...workers].map(([name, fn]) => {
    id(name, "agent");
    if (name === HOST || name === CALLER || typeof fn !== "function") throw new TypeError("Invalid agent");
    return [name, { state: "idle", caps: { routes: ["wake"], cancel: true, lookup: false, dedup: false } }];
  }));
  let state = initialSnapshot(scope === undefined ? "local" : scope);
  let seq = 0;
  let scheduled = false;
  /** @type {Map<Id, AbortController>} */
  const active = new Map();
  /** @type {Map<Id, Set<() => void>>} */
  const waiters = new Map();
  /** @type {Map<Id, unknown>} */
  const errors = new Map();
  /** @type {Map<Id, number>} */
  const remaining = new Map();
  /** @type {Map<Id, Map<string, WaitingItem>>} */
  const names = new Map();

  /** @param {string} type */
  function allocate(type) {
    return scope === undefined ? type + "-" + ++seq : JSON.stringify([scope, type, ++seq]);
  }

  /** @param {Id} agent */
  function requireAgent(agent) {
    if (!workers.has(agent)) throw new Error("Unknown agent: " + agent);
  }

  /** @param {Id} taskId */
  function lookup(taskId) {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) throw new Error("Unknown task: " + taskId);
    return task;
  }

  /** @param {Id} actor @param {Fact} fact @param {[Id, Fact][]} following */
  function commit(actor, fact, ...following) {
    /** @type {[Id, Fact][]} */
    const batch = [[actor, fact], ...following];
    const actions = [];
    let next = state;
    for (const [sender, item] of batch) {
      const eligible = item.kind === "tick" ? next.tasks.filter(t => t.status === "ready").map(t => t.id) : [];
      const decision = decide(next, { schema: 1, scope: next.scope, id: String(++seq), actor: sender, fact: item },
        { admission: "kernel", targets, capacity: concurrency, eligible, nowMs: 0 });
      next = decision.next;
      actions.push(...decision.actions);
    }
    state = next;
    if (waiters.size) {
      for (const task of state.tasks) {
        const listeners = waiters.get(task.id);
        if (listeners && (terminal(task) || task.dependencyFailed || task.status === "uncertain")) {
          for (const notify of listeners) notify();
        }
      }
    }
    for (const { intent } of actions) {
      if (intent.kind === "cancel") active.get(intent.attempt)?.abort();
    }
    return actions;
  }

  /** @param {Id} taskId @param {AbortSignal} [signal] @returns {Promise<string>} */
  function result(taskId, signal) {
    return new Promise((resolve, reject) => {
      if (signal !== undefined && !(signal instanceof AbortSignal)) {
        throw new TypeError("Expected an AbortSignal");
      }
      const listeners = waiters.get(taskId) ?? new Set();
      function settle() {
        const task = lookup(taskId);
        if (signal?.aborted) reject(failure(taskId, "wait_aborted"));
        else if (task.status === "succeeded") resolve(task.result ?? "");
        else if (task.status === "cancelled" || task.status === "failed" || task.status === "uncertain") {
          reject(failure(taskId, task.status, errors.get(taskId)));
        } else if (task.dependencyFailed) reject(failure(taskId, "dependency_failed"));
        else return;
        signal?.removeEventListener("abort", settle);
        listeners.delete(settle);
        if (!listeners.size) waiters.delete(taskId);
      }
      listeners.add(settle);
      waiters.set(taskId, listeners);
      signal?.addEventListener("abort", settle, { once: true });
      settle();
    });
  }

  /** @param {Start} turn @param {Exclude<TurnResult, {kind: "done"}>} outcome */
  function suspend(turn, outcome) {
    // Question workers and join children both consume depth. An application
    // question just parks a turn, so even a root-only team can ask one.
    if (outcome.kind !== "ask" || outcome.to !== CALLER) {
      let task = lookup(turn.task);
      for (let depth = 0; ; depth++) {
        if (depth >= maxDepth) throw new RangeError("Maximum delegation depth reached");
        if (!task.parentAttempt) break;
        const parent = state.attempts.find(a => a.id === task.parentAttempt);
        if (!parent) throw new Error("Missing parent attempt");
        task = lookup(parent.task);
      }
    }
    const previous = names.get(turn.task) ?? new Map();
    /** @type {Map<string, WaitingItem>} */
    const items = new Map();
    if (outcome.kind === "ask") {
      const { to, questionId, text: body } = outcome;
      if (to !== CALLER) requireAgent(to);
      items.set(questionId, { kind: "question", id: allocate("question"), to, body });
    } else if (outcome.kind === "join") {
      const children = Object.entries(outcome.children);
      const ids = new Map(children.map(([name]) => [name, allocate("child")]));
      for (const [name, job] of children) {
        requireAgent(job.to);
        const deps = job.after ?? [];
        uniqueIds(deps);
        items.set(name, { kind: "task", id: /** @type {string} */ (ids.get(name)),
          to: job.to, input: job.input, after: deps.map(d => ids.get(d) ?? d) });
      }
    } else throw new TypeError("Invalid worker result");

    for (const name of items.keys()) {
      id(name, "answer name");
      if (previous.has(name)) throw new Error("Answer name already used");
    }
    const open = [...items.values()];
    commit(turn.target, { kind: "park", attempt: turn.attempt, grant: turn.grant,
      open, waitFor: open.map(({ kind, id }) => ({ kind, id })) });
    names.set(turn.task, new Map([...previous, ...items]));
  }

  /** @param {Task} task @param {Start} turn @param {AbortSignal} signal */
  function inputFor(task, turn, signal) {
    /** @type {Record<string, string>} */
    const answers = Object.create(null);
    for (const [name, item] of names.get(task.id) ?? []) {
      if (item.kind === "task") answers[name] = lookup(item.id).result ?? "";
      else {
        const answer = state.mail.find(m => m.kind === "answer" && m.replyTo === item.id);
        if (!answer) throw new Error("Missing answer");
        answers[name] = answer.body;
      }
    }
    const question = task.question && state.mail.find(m => m.id === task.question);
    const notes = state.mail.filter(m => m.kind === "note" && turn.messageIds.includes(m.id)).map(m => m.body);
    return { taskId: task.id, attemptId: turn.attempt, input: task.input, answers, notes, signal,
      ...(question && { question: { id: question.id, from: question.from } }) };
  }

  /** @param {Start} turn @param {string} action */
  async function run(turn, action) {
    const controller = new AbortController();
    active.set(turn.attempt, controller);
    commit(HOST, { kind: "receipt", action, evidence: "accepted" });
    try {
      const worker = workers.get(turn.target);
      if (!worker) throw new Error("Missing worker");
      const task = lookup(turn.task);
      const outcome = await worker(inputFor(task, turn, controller.signal), turn.grant, task.lane);
      if (controller.signal.aborted) return;
      if (outcome.kind !== "done") {
        suspend(turn, outcome);
        return;
      }
      text(outcome.text);
      commit(turn.target, { kind: "report", attempt: turn.attempt, grant: turn.grant,
        result: outcome.text, outcome: "succeeded" });
    } catch (error) {
      if (!controller.signal.aborted) {
        /** @type {Fact} */
        const report = { kind: "report", attempt: turn.attempt, grant: turn.grant,
          result: "worker_failed", outcome: "failed" };
        const budget = remaining.get(turn.task) ?? 0;
        if (budget && error instanceof RetryableFailure) {
          commit(turn.target, report, [HOST, { kind: "release", grant: turn.grant }],
            [CALLER, { kind: "retry", task: turn.task, epoch: lookup(turn.task).epoch }]);
          remaining.set(turn.task, budget - 1);
          names.delete(turn.task);
        } else {
          errors.set(turn.task, error instanceof RetryableFailure ? error.cause : error);
          commit(turn.target, report);
        }
      }
    } finally {
      active.delete(turn.attempt);
      if (controller.signal.aborted) {
        const stop = state.pending.find(a => a.intent.kind === "cancel" && a.intent.attempt === turn.attempt);
        if (stop) commit(HOST, { kind: "receipt", action: stop.id, evidence: "stopped" });
      } else if (state.attempts.some(a => a.grant === turn.grant)) {
        commit(HOST, { kind: "release", grant: turn.grant });
      }
      if (terminal(lookup(turn.task))) {
        names.delete(turn.task);
        remaining.delete(turn.task);
      }
      schedule();
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      while (active.size < concurrency) {
        const start = commit(HOST, { kind: "tick" }).find(a =>
          a.intent.kind === "start" || a.intent.kind === "resume");
        if (!start) break;
        const { intent } = start;
        if (intent.kind === "start" || intent.kind === "resume") void run(intent, start.id);
      }
    });
  }

  /** @param {Job} job @param {number} [retries] @returns {Handle} */
  function submit({ to, input, after = [] }, retries = 0) {
    requireAgent(to);
    const task = allocate("task");
    commit(CALLER, { kind: "submit", task, lane: task, to, input, after });
    if (retries) remaining.set(task, retries);
    schedule();
    return {
      id: task,
      result: options => result(task, options?.signal),
      async cancel() {
        commit(CALLER, { kind: "stop", task, epoch: lookup(task).epoch });
        schedule();
        return lookup(task).status;
      },
    };
  }

  /** @param {Id} taskId @returns {Inspection} */
  function inspect(taskId) {
    const task = lookup(taskId);
    const { id, owner, epoch, status, target } = task;
    const attempts = state.attempts.filter(a => a.task === id).map(a => ({ ...a }));
    /** @type {Blocker[]} */
    const blockers = [];
    /** @param {Id} dependency */
    function check(dependency) {
      const other = lookup(dependency);
      if (other.status === "succeeded") return;
      const failed = terminal(other) || other.dependencyFailed;
      blockers.push({ kind: failed ? "dependency_failed" : "dependency", id: dependency });
    }
    if (status === "blocked" || status === "waiting") {
      task.after.forEach(check);
      for (const wait of task.waitsFor) {
        if (wait.kind === "task") check(wait.id);
        else if (!state.mail.some(m => m.kind === "answer" && m.replyTo === wait.id)) {
          const responder = state.tasks.find(t => t.question === wait.id);
          if (responder && (terminal(responder) || responder.dependencyFailed)) check(responder.id);
          else blockers.push({ kind: "question", id: wait.id });
        }
      }
    } else if (status === "ready" && state.attempts.filter(a => a.grant).length >= concurrency) {
      blockers.push({ kind: "capacity" });
    } else if (status === "stopping" || status === "uncertain") {
      blockers.push({ kind: status });
    }
    const next = terminal(task) || task.dependencyFailed ? "result"
      : status === "uncertain" ? "reconcile"
      : state.mail.some(m => m.kind === "question" && m.to === CALLER &&
          m.task === id && m.delivery === "pending") ? "answer" : "wait";
    return { id, rootTaskId: task.lane, scope: state.scope, status, target, owner, epoch, attempts, blockers, next };
  }

  /** @type {Team} */
  const team = {
    async delegate(job) { return submit(job); },

    status: task => lookup(task).status,

    async send({ to, text: body }) {
      requireAgent(to);
      const id = allocate("note");
      commit(CALLER, { kind: "post", mail: { kind: "note", id, from: CALLER, to, body } });
      return id;
    },

    inbox() {
      return state.mail.flatMap(m => {
        if (m.kind !== "question" || m.to !== CALLER || m.delivery !== "pending") return [];
        // The driver assigns a distinct lane per root and children inherit it.
        return [{ id: m.id, from: m.from, text: m.body, taskId: m.task,
          attemptId: m.attempt, rootTaskId: lookup(m.task).lane }];
      });
    },

    async reply(replyTo, body) {
      text(body);
      const q = state.mail.find(m => m.id === replyTo);
      if (q?.kind !== "question" || q.to !== CALLER || q.delivery === "suppressed") {
        throw new Error("Not a caller question");
      }
      const prior = state.mail.find(m => m.kind === "answer" && m.replyTo === q.id);
      if (prior) {
        if (prior.body !== body) {
          const error = new Error("Conflicting reply");
          if (scope !== undefined) Object.assign(error, { code: "conflict", taskId: q.task });
          throw error;
        }
        return;
      }
      commit(CALLER, { kind: "post", mail: { kind: "answer", id: allocate("answer"),
        from: CALLER, to: q.from, task: q.task, attempt: q.attempt, replyTo: q.id, body } });
      schedule();
    },
  };
  return { team, submit, inspect };
}
