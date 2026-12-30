/** @import {Agent, Execution, Handle, Session, StepResult, Transfer} from "../agentkernel/agents.js" */
/** @import {Turn} from "../agentkernel/coordination.js" */
/** @import {Storage} from "./checkpoint.js" */
/** @typedef {(turn: Turn & Execution) => StepResult | PromiseLike<StepResult>} StepWorker */
/** @typedef {{to: string, input: unknown, after?: readonly string[], key?: string, retries?: number}} Submission */
import { get, id, text } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { createDriver, RetryableFailure } from "./team.js";

const sessions = new WeakMap();

class Step {
  /** @param {StepWorker} worker */
  constructor(worker) {
    if (typeof worker !== "function") throw new TypeError("Expected a step function");
    this.worker = worker;
    Object.freeze(this);
  }
}

/** @param {StepWorker} worker */
export function step(worker) {
  return new Step(worker);
}

/** @template I,O @param {Session<I,O>} client */
export function session(client) {
  const sessionId = client.id;
  id(sessionId, "session");
  if (typeof client.run !== "function") throw new TypeError("Expected a session run method");
  const run = client.run.bind(client);
  /** @param {I} input @param {Execution} context */
  async function execute(input, context) {
    if (client.id !== sessionId) throw Object.assign(new Error("Session changed"), { code: "stale" });
    try {
      const value = await run(input, { ...context, sessionId });
      if (client.id !== sessionId) throw new Error("Session changed");
      return value;
    } catch (cause) {
      if (client.id === sessionId && cause instanceof Error && "code" in cause && cause.code === "failed") throw cause;
      throw Object.assign(new Error("Session outcome unknown", { cause }), { code: "uncertain" });
    }
  }
  sessions.set(execute, sessionId);
  return execute;
}

function progressLog() {
  /** @type {string[]} */
  const entries = [];
  /** @type {Set<() => void>} */
  const waiting = new Set();
  let closed = false;

  function notify() {
    for (const read of waiting) read();
  }

  /** @returns {AsyncIterableIterator<unknown>} */
  function subscribe() {
    let cursor = 0;
    let detached = false;
    return {
      [Symbol.asyncIterator]() { return this; },
      next() {
        return new Promise(resolve => {
          function read() {
            if (!detached && cursor < entries.length) {
              resolve({ done: false, value: JSON.parse(entries[cursor++]) });
            } else if (closed || detached) {
              resolve({ done: true, value: undefined });
            } else return;
            waiting.delete(read);
          }
          waiting.add(read);
          read();
        });
      },
      async return() {
        detached = true;
        notify();
        return { done: true, value: undefined };
      },
    };
  }

  return {
    subscribe,
    /** @param {unknown} value */
    publish(value) {
      if (closed) return;
      entries.push(canonical(value));
      notify();
    },
    close() {
      closed = true;
      notify();
    },
  };
}

/**
 * @param {{agents: Readonly<Record<string, Step | Agent<unknown, unknown>>>, concurrency?: number, maxDepth?: number, scope?: string, store?: Storage, allowHandoff?: (transfer: Transfer) => boolean}} options
 */
export function createTeam({ agents, concurrency = 1, maxDepth, scope = "local", store, allowHandoff }) {
  if (store !== undefined && typeof store?.open !== "function") throw new TypeError("Unsupported team store");
  const members = new Map(Object.entries(agents));
  /** @type {Map<string, {handle: Handle<unknown>, progress: ReturnType<typeof progressLog>}>} */
  const roots = new Map();
  /** @type {Record<string, (turn: Turn, grant: string, rootTaskId: string) => Promise<StepResult>>} */
  const workers = Object.create(null);
  for (const [name, member] of members) {
    if (!(member instanceof Step) && typeof member !== "function") throw new TypeError("Invalid agent");
    workers[name] = async (turn, grant, rootTaskId) => {
      const { taskId, attemptId, signal, notes, question } = turn;
      const root = get(roots, rootTaskId);
      let active = true;
      /** @type {Execution} */
      const context = {
        taskId, rootTaskId, attemptId, grant, scope, signal, notes, ...(question && { question }),
        progress(value) {
          if (active && !signal.aborted) root.progress.publish(value);
        },
      };
      try {
        const nested = root.handle.id !== taskId;
        let value;
        try {
          if (member instanceof Step) return await member.worker({ ...turn, ...context });
          value = await member(nested ? turn.input : JSON.parse(turn.input), context);
        } catch (error) {
          if (!(error instanceof Error) || error.name === "TimeoutError" || error.name === "AbortError" ||
              ("code" in error && error.code !== "failed")) throw error;
          throw new RetryableFailure("Business callback failed", { cause: error });
        }
        return { kind: "done", text: nested && typeof value === "string" ? value : canonical(value) };
      } finally {
        active = false;
      }
    };
  }

  const remote = new Set([...members].filter(([, agent]) => sessions.has(agent)).map(([name]) => name));
  const identity = canonical([...members].map(([name, member]) =>
    [name, member instanceof Step ? "step" : sessions.has(member) ? "session" : "function",
      sessions.get(member) ?? null]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const driver = createDriver({ agents: workers, concurrency, maxDepth },
    { scope, remote, allowHandoff, store, identity });

  /** @param {string} task */
  function handle(task) {
    return get(roots, task).handle;
  }

  /** @param {Submission} job */
  async function delegate({ to, input, after = [], key, retries }) {
    const member = get(members, to);
    const encoded = canonical(input);
    if (key !== undefined) id(key, "submission key");
    if (retries !== undefined && (!Number.isSafeInteger(retries) || retries < 0)) {
      throw new RangeError("Invalid retries");
    }
    const payload = key ? canonical([to, encoded, after]) : "";
    const prior = key && driver.submissions.get(key);
    if (prior) {
      if (prior.payload !== payload || (retries !== undefined && prior.retries !== retries)) {
        throw Object.assign(new Error("Conflicting submission"), { code: "conflict", taskId: prior.task });
      }
      return handle(prior.task);
    }

    let body = encoded;
    if (member instanceof Step) {
      text(input);
      body = input;
    }
    const task = driver.submit({ to, input: body, after }, retries, key, payload);
    return register(task.id, to);
  }

  /** @param {string} taskId @param {string} to */
  function register(taskId, to) {
    const task = driver.handle(taskId);
    const member = get(members, to);
    const progress = progressLog();
    task.result().then(progress.close, progress.close);
    /** @type {Handle<unknown>} */
    const accepted = {
      id: task.id,
      cancel: task.cancel,
      result: options => member instanceof Step ? task.result(options) : task.result(options).then(JSON.parse),
      progress: progress.subscribe,
    };
    roots.set(task.id, { handle: Object.freeze(accepted), progress });
    return accepted;
  }

  for (const root of driver.list()) register(root.id, root.target);
  driver.recover();
  return { ...driver.team, delegate, handle, inspect: driver.inspect, reconcile: driver.reconcile,
    list: driver.list, close: driver.close };
}
