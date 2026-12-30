/** @import {Action, Fact, Handle, Id, Job, ResultError, Task, Team, Turn, TurnResult, WaitingItem, Worker} from "../agentkernel/coordination.js" */
/** @import {Blocker, Inspection, Transfer, StepResult, SessionEvidence} from "../agentkernel/agents.js" */
/** @import {DomainEvent, Facts} from "../agentkernel/domain.js" */
/** @import {Storage, Submission, Checkpoint} from "./checkpoint.js" */
/** @typedef {Extract<Action['intent'], { kind: "start" | "resume" }>} Start */
/** @typedef {(turn: Turn, grant: Id, rootTaskId: Id) => StepResult | PromiseLike<StepResult>} Executable */
import { id, text, terminal, uniqueIds } from "../core/graph.js";
import { initialSnapshot, plan } from "../core/plan.js";
import { createDomain, decide } from "../core/domain.js";
import { canonical } from "../core/wire.js";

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
  return createDriver({ agents: workers, concurrency, maxDepth }).team;
}

/**
 * @param {{ agents: Readonly<Record<string, Executable>>, concurrency: number, maxDepth?: number }} options
 * @param {{scope: string, remote: Set<string>, identity: string, store?: Storage, allowHandoff?: (transfer: Transfer) => boolean}} [managed]
 */
export function createDriver({ agents, concurrency, maxDepth = 32 }, managed) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("Invalid concurrency");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) throw new RangeError("Invalid maxDepth");
  const workers = new Map(Object.entries(agents));
  const scope = managed?.scope;
  /** @type {Facts['targets']} */
  const targets = Object.fromEntries([...workers].map(([name, fn]) => {
    id(name, "agent");
    if (name === HOST || name === CALLER || typeof fn !== "function") throw new TypeError("Invalid agent");
    return [name, { state: "idle", instance: name, caps: { routes: ["wake"], cancel: true, lookup: false, dedup: false } }];
  }));
  const journal = managed?.store?.open(managed.scope);
  const restored = journal?.load();
  const local = restored?.local;
  if (local && local.members !== managed?.identity) {
    journal?.close();
    throw new Error("Different members or session instances");
  }
  let domain = restored?.domain ?? (managed && createDomain(managed.scope));
  let state = domain?.graph ?? initialSnapshot("local");
  let seq = local?.seq ?? 0;
  let scheduled = false;
  let closed = false;
  /** @type {Map<Id, AbortController>} */
  const active = new Map();
  /** @type {Map<Id, Set<() => void>>} */
  const waiters = new Map();
  /** @type {Map<Id, unknown>} */
  const errors = new Map();
  /** @type {Map<Id, number>} */
  const remaining = new Map(local?.remaining);
  /** @type {Map<Id, Map<string, WaitingItem>>} */
  const names = new Map(local?.names.map(([task, items]) => [task, new Map(items)]));
  /** @type {Map<Id, Submission>} */
  const submissions = new Map(local?.submissions);

  /** @returns {Checkpoint} */
  function checkpoint() {
    return { seq, members: managed?.identity ?? "", remaining: [...remaining],
      names: [...names].map(([task, items]) => [task, [...items]]), submissions: [...submissions] };
  }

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
    if (closed) throw new Error("Closed team");
    /** @type {[Id, Fact][]} */
    const batch = [[actor, fact], ...following];
    const actions = [];
    let next = state;
    let projection = domain;
    for (const [sender, item] of batch) {
      const event = { scope: next.scope, id: String(++seq), actor: sender, fact: item };
      if (projection) {
        const result = decide(projection, /** @type {DomainEvent} */ ({ ...event, schema: 2 }), {
          mode: "L3", namespace: "local", principal: sender, instance: sender, authorized: true,
          policy: "default", generation: projection.generation, capacity: concurrency, targets, nowMs: 0,
        });
        if (result.outcome === "stale" || result.outcome === "conflict") {
          throw Object.assign(new Error("Rejected " + item.kind), { code: result.outcome });
        }
        projection = result.next;
        next = projection.graph;
        actions.push(...result.actions);
        continue;
      }
      const eligible = item.kind === "tick" ? next.tasks.filter(t => t.status === "ready").map(t => t.id) : [];
      const decision = plan(next, { ...event, schema: 1 },
        { admission: "kernel", targets, capacity: concurrency, eligible, nowMs: 0 });
      next = decision.next;
      actions.push(...decision.actions);
    }
    if (projection && journal && next.revision !== state.revision) {
      journal.save(projection, checkpoint(), state.revision);
    }
    domain = projection;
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
    names.set(turn.task, new Map([...previous, ...items]));
    try {
      commit(turn.target, { kind: "park", attempt: turn.attempt, grant: turn.grant,
        open, waitFor: open.map(({ kind, id }) => ({ kind, id })) });
    } catch (error) {
      names.set(turn.task, previous);
      throw error;
    }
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
    const remote = managed?.remote.has(turn.target);
    const pending = state.pending.find(a => a.id === action);
    if (!pending) throw new Error("Missing dispatch");
    if (journal && domain) {
      const graph = { ...state, revision: state.revision + 1,
        pending: state.pending.map(a => a.id === action ? { ...a, state: /** @type {const} */ ("inflight") } : a) };
      journal.save({ ...domain, graph }, checkpoint(), state.revision);
      state = graph;
      domain = { ...domain, graph };
    } else if (remote) pending.state = "inflight";
    else commit(HOST, { kind: "receipt", action, evidence: "accepted" });
    try {
      const worker = workers.get(turn.target);
      if (!worker) throw new Error("Missing worker");
      const task = lookup(turn.task);
      let outcome = await worker(inputFor(task, turn, controller.signal), turn.grant, task.lane);
      if (controller.signal.aborted) return;
      if (managed && outcome.kind === "handoff") {
        const { to, then } = outcome;
        requireAgent(to);
        const { owner: from, epoch, target, id: taskId } = lookup(turn.task);
        if (managed.allowHandoff?.({ from, epoch, to, target, taskId }) !== true) {
          throw new Error("Handoff denied");
        }
        commit(from, { kind: "handoff", task: taskId, epoch, to });
        outcome = then;
      }
      if (outcome.kind === "handoff") throw new TypeError("Invalid worker result");
      if (outcome.kind !== "done") {
        suspend(turn, outcome);
        return;
      }
      text(outcome.text);
      commit(turn.target, { kind: "report", attempt: turn.attempt, grant: turn.grant,
        result: outcome.text, outcome: "succeeded" }, [HOST, { kind: "release", grant: turn.grant }]);
    } catch (error) {
      if (remote && error instanceof Error && "code" in error && error.code === "uncertain") {
        errors.set(turn.task, error);
        commit(HOST, { kind: "receipt", action, evidence: "unknown" });
      } else if (!controller.signal.aborted) {
        /** @type {Fact} */
        const report = { kind: "report", attempt: turn.attempt, grant: turn.grant,
          result: "worker_failed", outcome: "failed" };
        const budget = remaining.get(turn.task) ?? 0;
        if (budget && error instanceof RetryableFailure) {
          remaining.set(turn.task, budget - 1);
          names.delete(turn.task);
          commit(turn.target, report, [HOST, { kind: "release", grant: turn.grant }],
            [CALLER, { kind: "retry", task: turn.task, epoch: lookup(turn.task).epoch }]);
        } else {
          errors.set(turn.task, error instanceof RetryableFailure ? error.cause : error);
          commit(turn.target, report, [HOST, { kind: "release", grant: turn.grant }]);
        }
      }
    } finally {
      active.delete(turn.attempt);
      if (lookup(turn.task).status === "uncertain") {
        remaining.delete(turn.task);
      } else if (controller.signal.aborted) {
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
    if (scheduled || closed) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (closed) return;
      while (active.size < concurrency) {
        const starts = commit(HOST, { kind: "tick" }).filter(a =>
          a.intent.kind === "start" || a.intent.kind === "resume");
        if (!starts.length) break;
        for (const { id, intent } of starts) {
          if (!state.pending.some(a => a.id === id && a.state === "ready")) continue;
          if (intent.kind === "start" || intent.kind === "resume") void run(intent, id);
        }
      }
    });
  }

  /** @param {Job} job @param {number} [retries] @param {Id} [key] @param {string} [payload] */
  function submit({ to, input, after = [] }, retries = 0, key, payload = "") {
    requireAgent(to);
    const task = allocate("task");
    if (retries) remaining.set(task, retries);
    if (key) submissions.set(key, { payload, task, retries });
    try {
      commit(CALLER, { kind: "submit", task, lane: task, to, input, after });
    } catch (error) {
      remaining.delete(task);
      if (key) submissions.delete(key);
      throw error;
    }
    schedule();
    return handle(task);
  }

  /** @param {Id} task @returns {Handle} */
  function handle(task) {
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
  /** @param {SessionEvidence} evidence */
  function reconcile(evidence) {
    const { taskId, attemptId: attempt, grant, outcome } = evidence;
    const task = lookup(taskId);
    const current = state.attempts.find(a => a.id === attempt);
    if ((task.status !== "uncertain" && task.status !== "stopping") || task.current !== attempt || !current ||
        active.has(attempt) || !grant || current.grant !== grant || (!journal && !managed?.remote.has(task.target))) {
      throw new Error("Stale session evidence");
    }
    if (outcome === "stopped" && current.stopRequested) {
      commit(HOST, { kind: "stopped", attempt, grant });
    } else {
      if (current.stopRequested || (outcome !== "succeeded" && outcome !== "failed")) {
        throw new Error("Expected an authorized session outcome");
      }
      const result = outcome === "succeeded" ? canonical(evidence.value) : "session_failed";
      commit(task.target, { kind: "report", attempt, grant, outcome, result },
        [HOST, { kind: "release", grant }]);
    }
    errors.delete(taskId);
    schedule();
  }
  function recover() {
    if (!local) return;
    for (const action of state.pending) {
      if (action.state !== "inflight") continue;
      commit(HOST, { kind: "receipt", action: action.id, evidence: "unknown" });
    }
    for (const { id, state: phase, intent } of state.pending) {
      if (phase === "ready" && (intent.kind === "start" || intent.kind === "resume")) {
        void run(intent, id);
      }
    }
    if (state.tasks.some(t => t.status === "ready")) schedule();
  }

  function list() {
    return state.tasks.filter(t => t.id === t.lane).map(t => inspect(t.id));
  }

  function close() {
    if (active.size) throw new Error("Cannot close while a callback is running");
    closed = true;
    journal?.close();
  }

  return { team, submit, inspect, reconcile, handle, submissions, recover, list, close };
}
